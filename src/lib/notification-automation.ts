/**
 * PropertyPro - Notification Automation (read-only view)
 *
 * This module used to BE the scheduler: it constructed a singleton on import,
 * started a `setInterval` that ticked every minute, and held both the rule set
 * and the "when did this last run" state in process memory. Three things
 * followed from that, and all three were visible to tenants:
 *
 *   - the overdue rule re-sent a notice for every unpaid invoice every single
 *     day, forever, because nothing recorded what had already been sent;
 *   - each app instance (PM2 worker, container, dev hot-reload) ran its own
 *     timer, so a tenant received one copy per instance;
 *   - a restart reset `lastRun`, so a deploy could re-send the same day's mail.
 *
 * Scheduling now lives in /api/cron/notifications, the decisions live in
 * lib/notifications/policy.ts, and delivery is deduplicated through the
 * communication log. What remains here is a read-only projection of the admin
 * policy in the shape the notifications API already returned, so operators can
 * still see which automations are active and why.
 */

import { SystemSettingsNew } from "@/models";
import {
  resolveNotificationPolicy,
  type NotificationPolicy,
} from "@/lib/notifications/policy";
import { NotificationType } from "./notification-service";

/** Where an operator changes any of this. */
export const AUTOMATION_SETTINGS_PATH = "/dashboard/settings/notifications";

export interface AutomationRuleView {
  id: string;
  name: string;
  type: NotificationType;
  /** Human-readable summary of when this rule fires. */
  schedule: string;
  enabled: boolean;
  /** Which settings field controls it. */
  setting: string;
}

function describeDays(days: number[], suffix: string): string {
  if (days.length === 0) return "No days configured";
  return `${days.join(", ")} ${days.length === 1 ? "day" : "days"} ${suffix}`;
}

function projectAutomationRules(
  policy: NotificationPolicy
): AutomationRuleView[] {
  const masterOff = !policy.automatedEmailsEnabled;

  return [
    {
      id: "rent_reminders",
      name: "Upcoming rent reminders",
      type: NotificationType.PAYMENT_REMINDER,
      schedule: describeDays(policy.rentReminders.daysBefore, "before due"),
      enabled: !masterOff && policy.rentReminders.enabled,
      setting: "notificationPolicy.rentReminders",
    },
    {
      id: "overdue_notices",
      name: "Overdue payment notices",
      type: NotificationType.PAYMENT_OVERDUE,
      schedule:
        `First notice ${policy.overdueNotices.startAfterDays} day(s) past due, ` +
        `then every ${policy.overdueNotices.repeatEveryDays} day(s)` +
        (policy.overdueNotices.maxNotices > 0
          ? `, up to ${policy.overdueNotices.maxNotices} notice(s)`
          : ", with no limit"),
      enabled: !masterOff && policy.overdueNotices.enabled,
      setting: "notificationPolicy.overdueNotices",
    },
    {
      id: "lease_expiry",
      name: "Lease expiry notices",
      type: NotificationType.LEASE_EXPIRY,
      schedule: describeDays(policy.leaseExpiry.daysBefore, "before expiry"),
      enabled: !masterOff && policy.leaseExpiry.enabled,
      setting: "notificationPolicy.leaseExpiry",
    },
  ];
}

/** Current automation state, derived from the stored admin policy. */
export async function getAutomationRules(): Promise<AutomationRuleView[]> {
  const settings = await SystemSettingsNew.getSettings();
  const policy = resolveNotificationPolicy(
    (settings as any)?.notificationPolicy
  );
  return projectAutomationRules(policy);
}
