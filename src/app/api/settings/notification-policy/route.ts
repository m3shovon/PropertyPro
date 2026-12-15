/**
 * PropertyPro - Automated Notification Policy API
 *
 * Admin-only read/write for SystemSettingsNew.notificationPolicy — the rules
 * that decide when the system emails tenants on its own (rent reminders,
 * overdue notices, lease-expiry notices).
 *
 * The dispatcher reads this on every run, so a change here takes effect on the
 * next cron pass with no restart. Values are normalised through
 * resolveNotificationPolicy() on the way in and on the way out, so a document
 * written before this block existed reads back as the defaults rather than a
 * pile of undefined.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import SystemSettingsNew from "@/models/SystemSettingsNew";
import CommunicationLog from "@/models/CommunicationLog";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";
import { getEmailConfig } from "@/lib/services/email-config.service";
import {
  DEFAULT_NOTIFICATION_POLICY,
  resolveNotificationPolicy,
} from "@/lib/notifications/policy";
import {
  NOTIFICATION_DISPATCH_JOB,
  getJobHeartbeat,
} from "@/lib/notifications/run-heartbeat";

/**
 * Recent delivery counts, so the settings screen can show that the pipeline is
 * actually running rather than only what it is configured to do.
 */
async function getRecentActivity() {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [rows, lastSent] = await Promise.all([
    CommunicationLog.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: { kind: "$kind", status: "$status" }, count: { $sum: 1 } } },
    ]),
    CommunicationLog.findOne({ status: "sent" })
      .sort({ sentAt: -1 })
      .select("sentAt kind")
      .lean(),
  ]);

  const byKind: Record<string, { sent: number; failed: number }> = {};
  let sent = 0;
  let failed = 0;

  for (const row of rows as any[]) {
    const kind = row._id?.kind || "unknown";
    const bucket = (byKind[kind] ||= { sent: 0, failed: 0 });
    if (row._id?.status === "sent") {
      bucket.sent += row.count;
      sent += row.count;
    } else if (row._id?.status === "failed") {
      bucket.failed += row.count;
      failed += row.count;
    }
  }

  return {
    windowDays: 7,
    sent,
    failed,
    byKind,
    lastSentAt: (lastSent as any)?.sentAt ?? null,
  };
}

// ============================================================================
// GET /api/settings/notification-policy
// ============================================================================
export const GET = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const policy = resolveNotificationPolicy(
        (settings as any)?.notificationPolicy
      );
      const emailConfig = await getEmailConfig();
      const heartbeat = await getJobHeartbeat(NOTIFICATION_DISPATCH_JOB);

      return createSuccessResponse({
        policy,
        defaults: DEFAULT_NOTIFICATION_POLICY,
        email: {
          configured: emailConfig.configured,
          source: emailConfig.source,
        },
        activity: await getRecentActivity(),
        // Nothing is delivered unless an external scheduler calls the cron
        // endpoint, so the screen has to be able to say when it last did.
        scheduler: {
          lastRunAt: heartbeat?.lastRunAt ?? null,
          lastSuccessAt: heartbeat?.lastSuccessAt ?? null,
          lastSummary: heartbeat?.lastSummary ?? null,
        },
      });
    } catch (error) {
      console.error("GET /api/settings/notification-policy error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/settings/notification-policy
// ============================================================================
export const PUT = withPermissionAndDB("system_settings")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();

      // Everything is clamped by the resolver, so a malformed or out-of-range
      // value becomes the default instead of an error the admin has to decode
      // — except the two cases below, which are silent foot-guns worth naming.
      const policy = resolveNotificationPolicy(body?.policy ?? body);

      if (
        policy.rentReminders.enabled &&
        policy.rentReminders.daysBefore.length === 0
      ) {
        return createErrorResponse(
          "Rent reminders are enabled but no reminder days are configured. Add at least one day, or switch rent reminders off.",
          400
        );
      }
      if (
        policy.leaseExpiry.enabled &&
        policy.leaseExpiry.daysBefore.length === 0
      ) {
        return createErrorResponse(
          "Lease expiry notices are enabled but no notice days are configured. Add at least one day, or switch them off.",
          400
        );
      }

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const before = resolveNotificationPolicy(
        (settings as any)?.notificationPolicy
      );

      (settings as any).notificationPolicy = policy;
      settings.updatedBy = user.id as any;
      await settings.save();

      await auditSystemSettingsChange({
        section: "notification-policy",
        user: { id: user.id, email: user.email },
        request,
        before: before as unknown as Record<string, unknown>,
        after: policy as unknown as Record<string, unknown>,
      });

      return createSuccessResponse({
        policy,
        message: "Notification settings saved successfully",
      });
    } catch (error) {
      console.error("PUT /api/settings/notification-policy error:", error);
      return handleApiError(error);
    }
  }
);
