/**
 * PropertyPro - Automated Notification Dispatcher
 *
 * Single owner of every automated tenant notice (rent reminders, overdue
 * notices, lease-expiry notices). Invoked by /api/cron/notifications.
 *
 * It replaces the in-process `setInterval` engine that used to live in
 * lib/notification-automation.ts. That engine held its "already sent" state in
 * a process variable, so it re-sent the same overdue notice every day for as
 * long as an invoice stayed unpaid, once per running app instance, and it
 * ignored the tenant notification settings the product already exposed.
 *
 * The guarantees here are:
 *   - every notice occupies a fixed schedule slot (lib/notifications/policy)
 *   - a slot is reserved in the communication log BEFORE anything is sent, so
 *     concurrent runs and restarts cannot duplicate it
 *   - a slot missed by more than the backfill grace window is dropped, never
 *     queued, so a cron outage cannot produce a backlog blast
 *   - one email per recipient per pass, listing every item, rather than one
 *     email per invoice
 *   - the admin policy is the ceiling and tenant settings may only narrow it
 */

import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import {
  CommunicationLog,
  Invoice,
  Lease,
  SystemSettingsNew,
  TenantNotificationSettings,
} from "@/models";
import {
  MAX_COMMUNICATION_ATTEMPTS,
  type CommunicationKind,
} from "@/models/CommunicationLog";
import { InvoiceStatus, LeaseStatus } from "@/types";
import { EmailService } from "@/lib/email-service";
import { getEmailConfig } from "@/lib/services/email-config.service";
import {
  notificationService,
  NotificationType,
  NotificationPriority,
} from "@/lib/notification-service";
import {
  buildDedupeKey,
  daysBetween,
  getOverdueSlot,
  getReminderSlot,
  isWithinQuietHours,
  resolveNotificationPolicy,
  type NoticeSlot,
  type NotificationPolicy,
} from "@/lib/notifications/policy";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Cap the lookback when overdue notices are configured to never stop. */
const UNBOUNDED_OVERDUE_LOOKBACK_DAYS = 365;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface DispatchOptions {
  /** Injected for tests; defaults to the current time. */
  now?: Date;
  /** Force a read-only preview regardless of the stored policy. */
  dryRun?: boolean;
}

export interface DispatchPassResult {
  considered: number;
  scheduled: number;
  recipients: number;
  emailsSent: number;
  emailsFailed: number;
  alreadySent: number;
  quietHoursDeferred: number;
  optedOut: number;
  ineligible: number;
}

export interface DispatchRunResult {
  ran: boolean;
  reason?: string;
  dryRun: boolean;
  payments: DispatchPassResult;
  leaseExpiry: DispatchPassResult;
  capReached: boolean;
  errors: string[];
}

function emptyPass(): DispatchPassResult {
  return {
    considered: 0,
    scheduled: 0,
    recipients: 0,
    emailsSent: 0,
    emailsFailed: 0,
    alreadySent: 0,
    quietHoursDeferred: 0,
    optedOut: 0,
    ineligible: 0,
  };
}

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  firstName?: string;
  lastName?: string;
  email?: string;
  isActive?: boolean;
}

interface PendingItem {
  dedupeKey: string;
  kind: CommunicationKind;
  slot: NoticeSlot;
  invoiceId: mongoose.Types.ObjectId;
  leaseId?: mongoose.Types.ObjectId;
  propertyId?: mongoose.Types.ObjectId;
  invoiceNumber: string;
  propertyName?: string;
  amountDue: number;
  dueDate: Date;
  daysOverdue: number;
}

interface RecipientGroup {
  recipient: PopulatedUser;
  email: string;
  name: string;
  timezone: string;
  kind: CommunicationKind;
  items: PendingItem[];
}

function displayName(user: PopulatedUser | null | undefined): string {
  if (!user) return "Tenant";
  const name = `${user.firstName || ""} ${user.lastName || ""}`.trim();
  return name || user.email || "Tenant";
}

/**
 * Intersect the admin's schedule with the tenant's own.
 *
 * The admin policy is the ceiling: a tenant may remove reminder days they do
 * not want, never add days the admin has not sanctioned.
 */
function narrowDaysBefore(
  adminDays: number[],
  tenantDays: number[] | undefined,
  allowTenantOptOut: boolean
): number[] {
  if (!allowTenantOptOut || !Array.isArray(tenantDays) || tenantDays.length === 0) {
    return adminDays;
  }
  const tenantSet = new Set(tenantDays);
  const narrowed = adminDays.filter((day) => tenantSet.has(day));

  // A disjoint list is not an opt-out. Tenant settings rows are created with a
  // default schedule nobody chose, so an admin moving to, say, [5, 2] would
  // otherwise silently stop reminders for every tenant still holding the
  // [7, 3, 1] default. Turning reminders off is a separate, explicit switch;
  // when the two schedules share nothing, the admin's schedule applies.
  return narrowed.length > 0 ? narrowed : adminDays;
}

export class NotificationDispatchService {
  private emailService = new EmailService();

  async run(options: DispatchOptions = {}): Promise<DispatchRunResult> {
    const now = options.now ?? new Date();
    const result: DispatchRunResult = {
      ran: false,
      dryRun: false,
      payments: emptyPass(),
      leaseExpiry: emptyPass(),
      capReached: false,
      errors: [],
    };

    if (mongoose.connection.readyState !== 1) {
      await connectDB();
    }

    const settings = await SystemSettingsNew.getSettings();
    const policy = resolveNotificationPolicy(
      (settings as any)?.notificationPolicy
    );
    const dryRun = options.dryRun ?? policy.dryRun;
    result.dryRun = dryRun;

    if (!policy.automatedEmailsEnabled) {
      result.reason =
        "Automated notification emails are switched off in Settings › Notifications.";
      return result;
    }

    // Bail before doing any work when SMTP is not usable. Without this, every
    // notice would reserve a slot, fail to send, and burn a retry attempt.
    const emailConfig = await getEmailConfig();
    if (!emailConfig.configured) {
      result.reason =
        "Email is not configured. Set up SMTP in Settings › Email Configuration first.";
      return result;
    }

    result.ran = true;

    // A single budget shared by both passes so the ceiling means "emails from
    // this run", not "emails per category".
    const budget = { remaining: policy.maxEmailsPerRun };

    try {
      result.payments = await this.dispatchPaymentNotices(
        policy,
        now,
        dryRun,
        budget,
        result.errors
      );
    } catch (error) {
      result.errors.push(
        `Payment notices failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    try {
      result.leaseExpiry = await this.dispatchLeaseExpiryNotices(
        policy,
        now,
        dryRun,
        budget,
        result.errors
      );
    } catch (error) {
      result.errors.push(
        `Lease expiry notices failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }

    result.capReached = budget.remaining <= 0;
    return result;
  }

  // ==========================================================================
  // Rent reminders + overdue notices
  // ==========================================================================

  private async dispatchPaymentNotices(
    policy: NotificationPolicy,
    now: Date,
    dryRun: boolean,
    budget: { remaining: number },
    errors: string[]
  ): Promise<DispatchPassResult> {
    const pass = emptyPass();
    const remindersOn = policy.rentReminders.enabled;
    const overdueOn = policy.overdueNotices.enabled;
    if (!remindersOn && !overdueOn) return pass;

    // Bound the scan to the period that can still produce a slot, so the query
    // stays indexed and an install with years of history does not load every
    // invoice ever written.
    const lookaheadDays = remindersOn
      ? Math.max(0, ...policy.rentReminders.daysBefore)
      : 0;
    const overdueSpanDays = !overdueOn
      ? 0
      : policy.overdueNotices.maxNotices > 0
        ? policy.overdueNotices.startAfterDays +
          policy.overdueNotices.repeatEveryDays *
            policy.overdueNotices.maxNotices
        : UNBOUNDED_OVERDUE_LOOKBACK_DAYS;
    const graceDays = Math.ceil(policy.backfillGraceHours / 24);

    const windowEnd = new Date(now.getTime() + (lookaheadDays + 1) * DAY_MS);
    const windowStart = new Date(
      now.getTime() - (overdueSpanDays + graceDays + 1) * DAY_MS
    );

    const invoices = await Invoice.find({
      status: {
        $in: [
          InvoiceStatus.SCHEDULED,
          InvoiceStatus.ISSUED,
          InvoiceStatus.PARTIAL,
          InvoiceStatus.OVERDUE,
        ],
      },
      balanceRemaining: { $gt: policy.minimumBalance },
      dueDate: { $gte: windowStart, $lte: windowEnd },
      deletedAt: null,
    })
      .populate("tenantId", "firstName lastName email isActive")
      .populate("propertyId", "name")
      .lean();

    pass.considered = invoices.length;
    if (invoices.length === 0) return pass;

    // Automated dunning stops when the lease is no longer live: an ended
    // tenancy is a collections matter, not a reminder loop.
    const leaseIds = Array.from(
      new Set(
        invoices
          .map((invoice: any) => invoice.leaseId && String(invoice.leaseId))
          .filter(Boolean)
      )
    );
    const activeLeases = await Lease.find({
      _id: { $in: leaseIds },
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
      .select("_id")
      .lean();
    const activeLeaseIds = new Set(
      activeLeases.map((lease: any) => String(lease._id))
    );

    const tenantIds = Array.from(
      new Set(
        invoices
          .map((invoice: any) => invoice.tenantId?._id && String(invoice.tenantId._id))
          .filter(Boolean)
      )
    );
    const tenantSettings = await TenantNotificationSettings.find({
      tenantId: { $in: tenantIds },
    }).lean();
    const settingsByTenant = new Map(
      tenantSettings.map((entry: any) => [String(entry.tenantId), entry])
    );

    const groups = new Map<string, RecipientGroup>();

    for (const invoice of invoices as any[]) {
      const tenant = invoice.tenantId as PopulatedUser | null;
      const email = (tenant?.email || "").trim();

      if (!tenant?._id || !EMAIL_REGEX.test(email) || tenant.isActive === false) {
        pass.ineligible += 1;
        continue;
      }
      if (invoice.leaseId && !activeLeaseIds.has(String(invoice.leaseId))) {
        pass.ineligible += 1;
        continue;
      }

      const dueDate = new Date(invoice.dueDate);
      const isOverdue = dueDate.getTime() <= now.getTime();
      const prefs = settingsByTenant.get(String(tenant._id));

      let slot: NoticeSlot | null = null;
      let kind: CommunicationKind;

      if (isOverdue) {
        if (!overdueOn) continue;
        if (
          policy.allowTenantOptOut &&
          prefs &&
          (prefs.emailNotifications?.overdueNotices === false ||
            prefs.reminderSchedule?.overdueReminders === false)
        ) {
          pass.optedOut += 1;
          continue;
        }
        kind = "overdue_notice";
        slot = getOverdueSlot(
          dueDate,
          now,
          policy.overdueNotices,
          policy.backfillGraceHours
        );
      } else {
        if (!remindersOn) continue;
        // A schedule-only invoice has not been presented to the tenant yet.
        if (invoice.issueDate && new Date(invoice.issueDate).getTime() > now.getTime()) {
          pass.ineligible += 1;
          continue;
        }
        if (
          policy.allowTenantOptOut &&
          prefs &&
          prefs.emailNotifications?.paymentReminders === false
        ) {
          pass.optedOut += 1;
          continue;
        }
        const daysBefore = narrowDaysBefore(
          policy.rentReminders.daysBefore,
          policy.allowTenantOptOut
            ? prefs?.reminderSchedule?.daysBeforeDue
            : undefined,
          policy.allowTenantOptOut
        );
        if (daysBefore.length === 0) {
          pass.optedOut += 1;
          continue;
        }
        kind = "rent_reminder";
        slot = getReminderSlot(
          dueDate,
          now,
          daysBefore,
          policy.backfillGraceHours
        );
      }

      if (!slot) continue;

      pass.scheduled += 1;

      // Reminders and overdue notices never share an email — they say opposite
      // things — so the recipient key carries the kind.
      const groupKey = `${String(tenant._id)}:${kind}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          recipient: tenant,
          email,
          name: displayName(tenant),
          timezone:
            prefs?.preferences?.timezone?.trim() || policy.defaultTimezone,
          kind,
          items: [],
        };
        groups.set(groupKey, group);
      }

      group.items.push({
        dedupeKey: buildDedupeKey(
          kind === "overdue_notice" ? "overdue_notice" : "rent_reminder",
          String(invoice._id),
          slot.index
        ),
        kind,
        slot,
        invoiceId: invoice._id,
        leaseId: invoice.leaseId,
        propertyId: invoice.propertyId?._id ?? invoice.propertyId,
        invoiceNumber: invoice.invoiceNumber || String(invoice._id),
        propertyName: invoice.propertyId?.name,
        amountDue: Number(invoice.balanceRemaining ?? invoice.totalAmount ?? 0),
        dueDate,
        daysOverdue: isOverdue ? Math.max(0, daysBetween(dueDate, now)) : 0,
      });
    }

    // Batching is the default and what the industry does — one statement-style
    // email listing every outstanding item. An admin who turns it off gets the
    // legacy behaviour of one email per invoice, so the setting has to actually
    // reshape the groups rather than merely exist.
    const sendGroups: RecipientGroup[] = policy.batchPerRecipient
      ? Array.from(groups.values())
      : Array.from(groups.values()).flatMap((group) =>
          group.items.map((item) => ({ ...group, items: [item] }))
        );

    pass.recipients = groups.size;

    for (const group of sendGroups) {
      if (budget.remaining <= 0) break;

      if (isWithinQuietHours(now, group.timezone, policy.quietHours)) {
        pass.quietHoursDeferred += 1;
        continue;
      }

      const reserved = await this.reserveItems(group, now, dryRun);
      pass.alreadySent += group.items.length - reserved.items.length;
      if (reserved.items.length === 0) continue;

      if (dryRun) {
        pass.emailsSent += 1;
        budget.remaining -= 1;
        continue;
      }

      const isOverdue = group.kind === "overdue_notice";
      try {
        const sent = await this.emailService.sendPaymentNotice({
          tenantEmail: group.email,
          tenantName: group.name,
          isOverdue,
          items: reserved.items.map((item) => ({
            invoiceNumber: item.invoiceNumber,
            propertyName: item.propertyName,
            amountDue: item.amountDue,
            dueDate: item.dueDate,
            daysOverdue: item.daysOverdue,
          })),
        });
        if (!sent) throw new Error("Email service returned false");

        await this.markSent(reserved.ids, now);
        pass.emailsSent += 1;
        budget.remaining -= 1;

        await this.recordInApp(group, reserved.items, isOverdue);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        await this.markFailed(reserved.ids, message);
        pass.emailsFailed += 1;
        errors.push(`${group.email}: ${message}`);
      }
    }

    return pass;
  }

  // ==========================================================================
  // Lease expiry notices
  // ==========================================================================

  private async dispatchLeaseExpiryNotices(
    policy: NotificationPolicy,
    now: Date,
    dryRun: boolean,
    budget: { remaining: number },
    errors: string[]
  ): Promise<DispatchPassResult> {
    const pass = emptyPass();
    if (!policy.leaseExpiry.enabled) return pass;
    const daysBefore = policy.leaseExpiry.daysBefore;
    if (daysBefore.length === 0) return pass;

    const lookaheadDays = Math.max(...daysBefore);
    const graceDays = Math.ceil(policy.backfillGraceHours / 24);

    const leases = await Lease.find({
      status: LeaseStatus.ACTIVE,
      endDate: {
        $gte: new Date(now.getTime() - graceDays * DAY_MS),
        $lte: new Date(now.getTime() + (lookaheadDays + 1) * DAY_MS),
      },
      deletedAt: null,
    })
      .populate("tenantId", "firstName lastName email isActive")
      .populate({
        path: "propertyId",
        select: "name ownerId managerId",
        populate: [
          { path: "ownerId", select: "firstName lastName email isActive" },
          { path: "managerId", select: "firstName lastName email isActive" },
        ],
      })
      .lean();

    pass.considered = leases.length;

    for (const lease of leases as any[]) {
      if (budget.remaining <= 0) break;

      const endDate = new Date(lease.endDate);
      const slot = getReminderSlot(
        endDate,
        now,
        daysBefore,
        policy.backfillGraceHours
      );
      if (!slot) continue;

      pass.scheduled += 1;

      const property = lease.propertyId;
      const propertyName = property?.name;
      if (!propertyName) {
        pass.ineligible += 1;
        continue;
      }

      const daysUntilExpiry = Math.max(0, daysBetween(now, endDate));
      const tenant = lease.tenantId as PopulatedUser | null;

      const audience: Array<{
        user: PopulatedUser;
        role: "tenant" | "owner" | "manager";
      }> = [];

      if (tenant?._id && EMAIL_REGEX.test((tenant.email || "").trim())) {
        audience.push({ user: tenant, role: "tenant" });
      }
      if (policy.leaseExpiry.notifyStaff) {
        const owner = property?.ownerId as PopulatedUser | undefined;
        const manager = property?.managerId as PopulatedUser | undefined;
        if (owner?._id && EMAIL_REGEX.test((owner.email || "").trim())) {
          audience.push({ user: owner, role: "owner" });
        }
        if (
          manager?._id &&
          EMAIL_REGEX.test((manager.email || "").trim()) &&
          String(manager._id) !== String(owner?._id)
        ) {
          audience.push({ user: manager, role: "manager" });
        }
      }

      if (audience.length === 0) {
        pass.ineligible += 1;
        continue;
      }
      pass.recipients += audience.length;

      for (const { user, role } of audience) {
        if (budget.remaining <= 0) break;

        // Staff run the property; do-not-disturb applies to tenants only.
        if (
          role === "tenant" &&
          isWithinQuietHours(now, policy.defaultTimezone, policy.quietHours)
        ) {
          pass.quietHoursDeferred += 1;
          continue;
        }

        const dedupeKey = buildDedupeKey(
          "lease_expiry",
          String(lease._id),
          slot.index,
          String(user._id)
        );

        if (dryRun) {
          const exists = await CommunicationLog.exists({ dedupeKey });
          if (exists) {
            pass.alreadySent += 1;
            continue;
          }
          pass.emailsSent += 1;
          budget.remaining -= 1;
          continue;
        }

        const logId = await this.reserve({
          dedupeKey,
          kind: "lease_expiry",
          recipientUserId: user._id,
          recipientEmail: (user.email || "").trim().toLowerCase(),
          recipientRole: role,
          leaseId: lease._id,
          propertyId: property?._id ?? property,
          slotIndex: slot.index,
          slotDate: slot.slotDate,
          now,
        });
        if (!logId) {
          pass.alreadySent += 1;
          continue;
        }

        try {
          const sent =
            role === "tenant"
              ? await this.emailService.sendLeaseExpiryReminder(
                  user.email as string,
                  displayName(user),
                  propertyName,
                  endDate,
                  daysUntilExpiry
                )
              : await this.emailService.sendLeaseExpiryReminderToLandlord(
                  user.email as string,
                  displayName(user),
                  propertyName,
                  displayName(tenant),
                  endDate,
                  daysUntilExpiry,
                  String(lease._id)
                );
          if (!sent) throw new Error("Email service returned false");

          await this.markSent([logId], now);
          pass.emailsSent += 1;
          budget.remaining -= 1;

          await notificationService.sendNotification({
            type: NotificationType.LEASE_EXPIRY,
            priority:
              daysUntilExpiry <= 30
                ? NotificationPriority.HIGH
                : NotificationPriority.NORMAL,
            userId: String(user._id),
            title:
              role === "tenant"
                ? "Lease Expiry Notice"
                : "Lease Expiring Soon - Action Required",
            message:
              role === "tenant"
                ? `Your lease expires in ${daysUntilExpiry} day${
                    daysUntilExpiry === 1 ? "" : "s"
                  }`
                : `Lease for ${propertyName} expires in ${daysUntilExpiry} day${
                    daysUntilExpiry === 1 ? "" : "s"
                  }`,
            // The email has already been delivered and logged above; this call
            // exists only to raise the in-app + push copy.
            preferences: { email: false, inApp: true },
            data: {
              audience: role === "tenant" ? "tenant" : "staff",
              recipientRole: role,
              leaseId: String(lease._id),
              propertyId: property?._id ? String(property._id) : undefined,
              propertyName,
              expiryDate: endDate.toISOString(),
              daysUntilExpiry,
              actionUrl: `/dashboard/leases/${String(lease._id)}`,
            },
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          await this.markFailed([logId], message);
          pass.emailsFailed += 1;
          errors.push(`${user.email}: ${message}`);
        }
      }
    }

    return pass;
  }

  // ==========================================================================
  // Communication-log reservation
  // ==========================================================================

  /**
   * Claim a slot, or report that it is already spoken for.
   *
   * The insert IS the claim: the unique index on `dedupeKey` makes it atomic
   * across processes. A duplicate means the slot was already handled — the only
   * exception is a row left in `failed` with attempts to spare, which is
   * re-claimed conditionally so a transient SMTP error can be retried without
   * ever re-sending a message that actually went out.
   */
  private async reserve(entry: {
    dedupeKey: string;
    kind: CommunicationKind;
    recipientUserId?: mongoose.Types.ObjectId;
    recipientEmail: string;
    recipientRole?: string;
    invoiceId?: mongoose.Types.ObjectId;
    leaseId?: mongoose.Types.ObjectId;
    propertyId?: mongoose.Types.ObjectId;
    slotIndex: number;
    slotDate: Date;
    now: Date;
    metadata?: Record<string, any>;
  }): Promise<mongoose.Types.ObjectId | null> {
    const { now, ...fields } = entry;
    try {
      const created = await CommunicationLog.create({
        ...fields,
        channel: "email",
        status: "pending",
        attempts: 1,
        lastAttemptAt: now,
      });
      return created._id as mongoose.Types.ObjectId;
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;

      const retried = await CommunicationLog.findOneAndUpdate(
        {
          dedupeKey: entry.dedupeKey,
          status: "failed",
          attempts: { $lt: MAX_COMMUNICATION_ATTEMPTS },
        },
        {
          $set: { status: "pending", lastAttemptAt: now, error: null },
          $inc: { attempts: 1 },
        },
        { new: true }
      );
      return (retried?._id as mongoose.Types.ObjectId) ?? null;
    }
  }

  /** Reserve every item in a batch; returns only the ones we actually own. */
  private async reserveItems(
    group: RecipientGroup,
    now: Date,
    dryRun: boolean
  ): Promise<{ ids: mongoose.Types.ObjectId[]; items: PendingItem[] }> {
    const ids: mongoose.Types.ObjectId[] = [];
    const items: PendingItem[] = [];

    if (dryRun) {
      // A preview must not consume slots, so detect duplicates by reading.
      const keys = group.items.map((item) => item.dedupeKey);
      const existing = await CommunicationLog.find({ dedupeKey: { $in: keys } })
        .select("dedupeKey")
        .lean();
      const taken = new Set(existing.map((row: any) => row.dedupeKey));
      return {
        ids: [],
        items: group.items.filter((item) => !taken.has(item.dedupeKey)),
      };
    }

    for (const item of group.items) {
      const logId = await this.reserve({
        dedupeKey: item.dedupeKey,
        kind: item.kind,
        recipientUserId: group.recipient._id,
        recipientEmail: group.email.toLowerCase(),
        recipientRole: "tenant",
        invoiceId: item.invoiceId,
        leaseId: item.leaseId,
        propertyId: item.propertyId,
        slotIndex: item.slot.index,
        slotDate: item.slot.slotDate,
        now,
        metadata: {
          invoiceNumber: item.invoiceNumber,
          amountDue: item.amountDue,
          daysOverdue: item.daysOverdue,
        },
      });
      if (logId) {
        ids.push(logId);
        items.push(item);
      }
    }

    return { ids, items };
  }

  private async markSent(
    ids: mongoose.Types.ObjectId[],
    now: Date
  ): Promise<void> {
    if (ids.length === 0) return;
    await CommunicationLog.updateMany(
      { _id: { $in: ids } },
      { $set: { status: "sent", sentAt: now }, $unset: { error: 1 } }
    ).catch((error) => {
      // The message is already out. Never surface this as a send failure — that
      // would invite a manual resend of something the tenant has received.
      console.error("Communication log update failed after send:", error);
    });
  }

  private async markFailed(
    ids: mongoose.Types.ObjectId[],
    message: string
  ): Promise<void> {
    if (ids.length === 0) return;
    await CommunicationLog.updateMany(
      { _id: { $in: ids } },
      { $set: { status: "failed", error: message.slice(0, 1000) } }
    ).catch(() => undefined);
  }

  /** Raise the in-app + push copy of a payment notice that was just emailed. */
  private async recordInApp(
    group: RecipientGroup,
    items: PendingItem[],
    isOverdue: boolean
  ): Promise<void> {
    const total = items.reduce((sum, item) => sum + item.amountDue, 0);
    const summary =
      items.length === 1
        ? `Invoice ${items[0].invoiceNumber}`
        : `${items.length} invoices`;

    try {
      await notificationService.sendNotification({
        type: isOverdue
          ? NotificationType.PAYMENT_OVERDUE
          : NotificationType.PAYMENT_REMINDER,
        priority: isOverdue
          ? NotificationPriority.HIGH
          : NotificationPriority.NORMAL,
        userId: String(group.recipient._id),
        title: isOverdue ? "Overdue Payment Notice" : "Upcoming Payment Reminder",
        message: isOverdue
          ? `${summary} past due.`
          : `${summary} due soon.`,
        // Email already went out through the batched template above.
        preferences: { email: false, inApp: true },
        data: {
          audience: "tenant",
          recipientRole: "tenant",
          tenantId: String(group.recipient._id),
          invoiceId: items.length === 1 ? String(items[0].invoiceId) : undefined,
          amountDue: total,
          actionUrl: "/dashboard/payments",
        },
      });
    } catch (error) {
      // An in-app record is a convenience; the email is the notice itself.
      console.error("Failed to store in-app payment notice:", error);
    }
  }
}

export const notificationDispatchService = new NotificationDispatchService();
