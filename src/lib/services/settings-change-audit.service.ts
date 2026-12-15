/**
 * PropertyPro - System settings change audit
 *
 * One audit-trail entry per admin settings save (email/SMTP, payment
 * gateways, storage, property configuration). Credential changes previously
 * left NO trace while cosmetic display tweaks were fully versioned.
 *
 * Callers pass SECRET-MASKED snapshots (the routes' own serialize functions,
 * which expose secrets only as hasSecret/hasPassword booleans) taken before
 * and after the save — so the audit log records WHICH fields changed without
 * ever storing credential values. Logging is best-effort: an audit failure
 * must never fail the settings save itself.
 */

import { NextRequest } from "next/server";
import { auditService } from "@/lib/audit-service";
import { AuditAction, AuditCategory, AuditSeverity } from "@/models/AuditLog";

/** Top-level keys whose (masked) values differ between the two snapshots. */
export function diffSettingsKeys(
  before: Record<string, unknown>,
  after: Record<string, unknown>
): string[] {
  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);
  const changed: string[] = [];
  for (const key of keys) {
    if (JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key])) {
      changed.push(key);
    }
  }
  return changed;
}

function pick(
  source: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    picked[key] = source?.[key];
  }
  return picked;
}

export async function auditSystemSettingsChange(options: {
  /** Settings section slug, e.g. "email", "payment", "storage". */
  section: string;
  user: { id: string; email?: string };
  request?: NextRequest;
  /** Secret-masked snapshot BEFORE the save. */
  before: Record<string, unknown>;
  /** Secret-masked snapshot AFTER the save. */
  after: Record<string, unknown>;
}): Promise<void> {
  try {
    const changedKeys = diffSettingsKeys(options.before, options.after);
    if (changedKeys.length === 0) return;

    const context = options.request
      ? auditService.extractContextFromRequest(options.request, options.user)
      : { userId: options.user.id, userEmail: options.user.email };

    await auditService.logEvent(
      {
        category: AuditCategory.SYSTEM_CONFIGURATION,
        action: AuditAction.SETTINGS_CHANGED,
        severity: AuditSeverity.MEDIUM,
        description: `${options.section} settings changed: ${changedKeys.join(", ")}`,
        resourceType: "settings",
        resourceName: options.section,
        details: { section: options.section, changedKeys },
        oldValues: pick(options.before, changedKeys),
        newValues: pick(options.after, changedKeys),
        tags: ["settings", options.section],
      },
      context
    );
  } catch (error) {
    // Best-effort: never let audit logging break a settings save.
    console.error(
      `Failed to audit ${options.section} settings change:`,
      error
    );
  }
}
