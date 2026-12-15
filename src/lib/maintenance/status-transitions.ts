/**
 * PropertyPro - Maintenance status transition rules
 *
 * The same four transitions (assign / start / complete / cancel) were being
 * re-implemented in four places — PATCH /api/maintenance/[id], PATCH
 * /api/maintenance/[id]/status, /bulk-assign and /bulk-status — and each one
 * disagreed with the others. The detail page could complete a request that had
 * never been started because it posted to the first route; the list page could
 * not, because it posted to the second. Bulk endpoints skipped the rules
 * entirely and would happily move a cancelled request back to in_progress.
 *
 * This is the single source of truth: which statuses an action may run from,
 * what status it lands on, and who is allowed to run it.
 */

import { MaintenanceStatus } from "@/types";

export type MaintenanceAction =
  | "assign"
  | "reassign"
  | "start"
  | "complete"
  | "cancel";

/** PATCH /api/maintenance/[id] historically used different verbs. */
const ACTION_ALIASES: Record<string, MaintenanceAction> = {
  assign: "assign",
  reassign: "reassign",
  start: "start",
  startwork: "start",
  complete: "complete",
  completework: "complete",
  cancel: "cancel",
};

export function normalizeMaintenanceAction(
  action: unknown
): MaintenanceAction | null {
  if (typeof action !== "string") return null;
  return ACTION_ALIASES[action.trim().toLowerCase()] ?? null;
}

/** Terminal statuses accept no further transitions. */
export const TERMINAL_STATUSES: MaintenanceStatus[] = [
  MaintenanceStatus.COMPLETED,
  MaintenanceStatus.CANCELLED,
];

export function isTerminalStatus(status: MaintenanceStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

interface TransitionRule {
  /** Statuses the action may be invoked from. */
  from: MaintenanceStatus[];
  /** Status the request lands on. */
  to: MaintenanceStatus;
  /** Message shown when `from` does not match. */
  invalidFromMessage: string;
}

const TRANSITIONS: Record<MaintenanceAction, TransitionRule> = {
  assign: {
    from: [
      MaintenanceStatus.SUBMITTED,
      MaintenanceStatus.ASSIGNED,
      MaintenanceStatus.IN_PROGRESS,
    ],
    to: MaintenanceStatus.ASSIGNED,
    invalidFromMessage:
      "Completed or cancelled requests cannot be assigned",
  },
  reassign: {
    from: [
      MaintenanceStatus.SUBMITTED,
      MaintenanceStatus.ASSIGNED,
      MaintenanceStatus.IN_PROGRESS,
    ],
    to: MaintenanceStatus.ASSIGNED,
    invalidFromMessage:
      "Completed or cancelled requests cannot be reassigned",
  },
  start: {
    from: [MaintenanceStatus.ASSIGNED],
    to: MaintenanceStatus.IN_PROGRESS,
    invalidFromMessage: "Can only start work on assigned requests",
  },
  complete: {
    // Work has to have been started. Both screens only offer "Mark complete"
    // on an in-progress request, so this is what the UI already implies —
    // PATCH /api/maintenance/[id] just wasn't enforcing it, and would complete
    // a request straight from `submitted` with nobody ever assigned to it.
    from: [MaintenanceStatus.IN_PROGRESS],
    to: MaintenanceStatus.COMPLETED,
    invalidFromMessage: "Can only complete requests that are in progress",
  },
  cancel: {
    from: [
      MaintenanceStatus.SUBMITTED,
      MaintenanceStatus.ASSIGNED,
      MaintenanceStatus.IN_PROGRESS,
    ],
    to: MaintenanceStatus.CANCELLED,
    invalidFromMessage:
      "Completed or cancelled requests cannot be cancelled",
  },
};

export interface TransitionCheck {
  allowed: boolean;
  /** Status to write when `allowed`. */
  nextStatus?: MaintenanceStatus;
  /** Human-readable reason when not allowed. */
  reason?: string;
}

/**
 * Can `action` run against a request currently in `currentStatus`?
 *
 * Re-running an action that lands on the status the request already holds is
 * rejected rather than silently no-op'd, so "start work" on an already-started
 * request tells the operator what happened instead of appearing to succeed.
 */
export function checkTransition(
  action: MaintenanceAction,
  currentStatus: MaintenanceStatus
): TransitionCheck {
  const rule = TRANSITIONS[action];
  if (!rule) {
    return { allowed: false, reason: "Invalid action specified" };
  }

  if (!rule.from.includes(currentStatus)) {
    return { allowed: false, reason: rule.invalidFromMessage };
  }

  // `assign` is the one action that may legitimately re-target a request that
  // is already assigned — that is what reassignment is.
  if (
    rule.to === currentStatus &&
    action !== "assign" &&
    action !== "reassign"
  ) {
    return {
      allowed: false,
      reason: `Request is already ${currentStatus.replaceAll("_", " ")}`,
    };
  }

  return { allowed: true, nextStatus: rule.to };
}

// ============================================================================
// Note log
// ============================================================================

/** Longest single note a caller may append. */
export const MAX_NOTE_LENGTH = 1000;

/** Longest the accumulated note log may grow (matches the schema maxlength). */
export const MAX_NOTES_LENGTH = 10000;

/**
 * `notes` is a single append-only text log, not an array — two bulk endpoints
 * were issuing `$push` against it, which MongoDB rejects outright ("the field
 * 'notes' must be an array"), so every bulk operation carrying a note failed.
 *
 * Appending also used to be unbounded against a 1000-character schema cap, so
 * a request accumulated notes until every subsequent save threw a validation
 * error. The log is trimmed from the oldest entry instead.
 */
export function appendMaintenanceNote(
  existingNotes: string | undefined | null,
  note: string,
  options: { authorName?: string; label?: string; timestamp?: Date } = {}
): string {
  const trimmed = note.trim().slice(0, MAX_NOTE_LENGTH);
  const timestamp = (options.timestamp ?? new Date()).toISOString();
  const author = options.authorName?.trim() || "System";
  const label = options.label ? ` (${options.label})` : "";
  const entry = `[${timestamp}] ${author}${label}: ${trimmed}`;

  const combined = existingNotes ? `${existingNotes}\n${entry}` : entry;
  if (combined.length <= MAX_NOTES_LENGTH) {
    return combined;
  }

  // Drop whole entries from the front until the log fits; a single entry can
  // never exceed the cap on its own because it is length-limited above.
  const lines = combined.split("\n");
  while (lines.length > 1 && lines.join("\n").length > MAX_NOTES_LENGTH) {
    lines.shift();
  }
  return lines.join("\n").slice(-MAX_NOTES_LENGTH);
}

/** Display name for a note author, falling back rather than printing "undefined". */
export function noteAuthorName(user: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}): string {
  const name = `${user.firstName || ""} ${user.lastName || ""}`.trim();
  return name || user.email || "User";
}
