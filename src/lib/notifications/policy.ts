/**
 * PropertyPro - Automated Notification Policy
 *
 * Pure resolution + scheduling logic for automated tenant notices. Kept free of
 * database and network access so the dunning schedule can be unit-tested and so
 * every caller (dispatcher, cron, settings API, admin UI) agrees on one set of
 * defaults.
 *
 * The scheduling model is slot-based rather than "send if overdue". Each notice
 * a lease can ever produce has a fixed calendar slot derived from the invoice's
 * own dates, so a given slot either fires once or not at all — the dispatcher
 * then reserves that slot in the communication log before sending. That pairing
 * is what makes the pipeline idempotent across restarts, overlapping cron runs
 * and multiple app instances.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface NotificationPolicy {
  automatedEmailsEnabled: boolean;
  dryRun: boolean;
  batchPerRecipient: boolean;
  allowTenantOptOut: boolean;
  minimumBalance: number;
  maxEmailsPerRun: number;
  backfillGraceHours: number;
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
  };
  defaultTimezone: string;
  rentReminders: {
    enabled: boolean;
    daysBefore: number[];
  };
  overdueNotices: {
    enabled: boolean;
    startAfterDays: number;
    repeatEveryDays: number;
    maxNotices: number;
  };
  leaseExpiry: {
    enabled: boolean;
    daysBefore: number[];
    notifyStaff: boolean;
  };
}

export const DEFAULT_NOTIFICATION_POLICY: NotificationPolicy = {
  automatedEmailsEnabled: true,
  dryRun: false,
  batchPerRecipient: true,
  allowTenantOptOut: true,
  minimumBalance: 1,
  maxEmailsPerRun: 200,
  backfillGraceHours: 24,
  quietHours: { enabled: true, start: "21:00", end: "08:00" },
  defaultTimezone: "America/New_York",
  rentReminders: { enabled: true, daysBefore: [7, 3, 1] },
  overdueNotices: {
    enabled: true,
    startAfterDays: 1,
    repeatEveryDays: 7,
    maxNotices: 4,
  },
  leaseExpiry: {
    enabled: true,
    daysBefore: [90, 60, 30, 14, 7],
    notifyStaff: true,
  },
};

function toBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function toInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed =
    typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function toAmount(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

function toTime(value: unknown, fallback: string): string {
  return typeof value === "string" && TIME_PATTERN.test(value.trim())
    ? value.trim()
    : fallback;
}

/**
 * Normalise a day-offset list: integers only, de-duplicated, descending, capped
 * at 12 entries so a hand-edited settings document can never turn one invoice
 * into a hundred emails.
 */
export function normalizeDayOffsets(
  value: unknown,
  fallback: number[],
  { max = 365, limit = 12 }: { max?: number; limit?: number } = {}
): number[] {
  if (!Array.isArray(value)) return [...fallback];
  const cleaned = value
    .map((entry) =>
      typeof entry === "number" ? entry : Number.parseInt(String(entry), 10)
    )
    .filter(
      (entry): entry is number =>
        Number.isInteger(entry) && entry >= 0 && entry <= max
    );
  const unique = Array.from(new Set(cleaned)).sort((a, b) => b - a);
  return unique.slice(0, limit);
}

/** Fill in every missing path so callers never branch on `undefined`. */
export function resolveNotificationPolicy(raw: unknown): NotificationPolicy {
  const source = (raw ?? {}) as Record<string, any>;
  const d = DEFAULT_NOTIFICATION_POLICY;

  return {
    automatedEmailsEnabled: toBool(
      source.automatedEmailsEnabled,
      d.automatedEmailsEnabled
    ),
    dryRun: toBool(source.dryRun, d.dryRun),
    batchPerRecipient: toBool(source.batchPerRecipient, d.batchPerRecipient),
    allowTenantOptOut: toBool(source.allowTenantOptOut, d.allowTenantOptOut),
    minimumBalance: toAmount(source.minimumBalance, d.minimumBalance),
    maxEmailsPerRun: toInt(source.maxEmailsPerRun, d.maxEmailsPerRun, 1, 5000),
    backfillGraceHours: toInt(
      source.backfillGraceHours,
      d.backfillGraceHours,
      1,
      720
    ),
    quietHours: {
      enabled: toBool(source.quietHours?.enabled, d.quietHours.enabled),
      start: toTime(source.quietHours?.start, d.quietHours.start),
      end: toTime(source.quietHours?.end, d.quietHours.end),
    },
    defaultTimezone:
      typeof source.defaultTimezone === "string" && source.defaultTimezone.trim()
        ? source.defaultTimezone.trim()
        : d.defaultTimezone,
    rentReminders: {
      enabled: toBool(source.rentReminders?.enabled, d.rentReminders.enabled),
      daysBefore: normalizeDayOffsets(
        source.rentReminders?.daysBefore,
        d.rentReminders.daysBefore,
        { max: 90 }
      ),
    },
    overdueNotices: {
      enabled: toBool(source.overdueNotices?.enabled, d.overdueNotices.enabled),
      startAfterDays: toInt(
        source.overdueNotices?.startAfterDays,
        d.overdueNotices.startAfterDays,
        0,
        90
      ),
      repeatEveryDays: toInt(
        source.overdueNotices?.repeatEveryDays,
        d.overdueNotices.repeatEveryDays,
        1,
        90
      ),
      maxNotices: toInt(
        source.overdueNotices?.maxNotices,
        d.overdueNotices.maxNotices,
        0,
        50
      ),
    },
    leaseExpiry: {
      enabled: toBool(source.leaseExpiry?.enabled, d.leaseExpiry.enabled),
      daysBefore: normalizeDayOffsets(
        source.leaseExpiry?.daysBefore,
        d.leaseExpiry.daysBefore,
        { max: 365 }
      ),
      notifyStaff: toBool(
        source.leaseExpiry?.notifyStaff,
        d.leaseExpiry.notifyStaff
      ),
    },
  };
}

// ============================================================================
// Slot scheduling
// ============================================================================

export interface NoticeSlot {
  /** 1-based position in the sequence: reminder #1, overdue notice #2, … */
  index: number;
  /** The calendar moment this slot was supposed to go out. */
  slotDate: Date;
  /** Days between the reference date and the slot (negative = before). */
  offsetDays: number;
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  );
}

/** Whole days between two instants, counted on calendar-day boundaries. */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfUtcDay(to) - startOfUtcDay(from)) / DAY_MS);
}

/**
 * Reject a slot whose moment has passed by more than the grace window.
 *
 * This is the backfill guard. Without it, enabling reminders on an install with
 * a year of unpaid invoices — or a cron that was simply switched off for a
 * fortnight — would dispatch every missed slot at once. A slot is either
 * delivered close to its intended day or skipped for good.
 */
export function isSlotDeliverable(
  slotDate: Date,
  now: Date,
  backfillGraceHours: number
): boolean {
  const age = now.getTime() - slotDate.getTime();
  if (age < 0) return false;
  return age <= backfillGraceHours * HOUR_MS;
}

/**
 * The upcoming-payment reminder due right now, if any.
 *
 * Picks the nearest configured offset whose slot has already arrived, so a run
 * delayed by a few hours still sends the correct reminder instead of silently
 * skipping to the next one.
 */
export function getReminderSlot(
  dueDate: Date,
  now: Date,
  daysBefore: number[],
  backfillGraceHours: number
): NoticeSlot | null {
  if (daysBefore.length === 0) return null;

  // Descending offsets = chronological order, so the last match is the newest
  // slot that has already come due.
  const ordered = [...daysBefore].sort((a, b) => b - a);
  let matched: NoticeSlot | null = null;

  for (let position = 0; position < ordered.length; position++) {
    const offset = ordered[position];
    const slotDate = new Date(dueDate.getTime() - offset * DAY_MS);
    if (slotDate.getTime() <= now.getTime()) {
      matched = { index: position + 1, slotDate, offsetDays: -offset };
    }
  }

  if (!matched) return null;
  if (!isSlotDeliverable(matched.slotDate, now, backfillGraceHours)) return null;
  return matched;
}

/**
 * The overdue notice due right now, if any.
 *
 * Slots sit at `startAfterDays`, then every `repeatEveryDays` after that, and
 * stop at `maxNotices` (0 = no ceiling). Returning the containing slot rather
 * than requiring an exact day match is deliberate: it lets a late run catch up
 * within the grace window, while the slot index keeps the reservation key
 * stable so the catch-up cannot duplicate a notice that already went out.
 */
export function getOverdueSlot(
  dueDate: Date,
  now: Date,
  config: {
    startAfterDays: number;
    repeatEveryDays: number;
    maxNotices: number;
  },
  backfillGraceHours: number
): NoticeSlot | null {
  const { startAfterDays, repeatEveryDays, maxNotices } = config;
  if (repeatEveryDays < 1) return null;

  const daysOverdue = daysBetween(dueDate, now);
  const offsetFromFirst = daysOverdue - startAfterDays;
  if (offsetFromFirst < 0) return null;

  const sequence = Math.floor(offsetFromFirst / repeatEveryDays);
  const index = sequence + 1;
  if (maxNotices > 0 && index > maxNotices) return null;

  const slotDays = startAfterDays + sequence * repeatEveryDays;
  const slotDate = new Date(dueDate.getTime() + slotDays * DAY_MS);
  if (!isSlotDeliverable(slotDate, now, backfillGraceHours)) return null;

  return { index, slotDate, offsetDays: slotDays };
}

// ============================================================================
// Quiet hours
// ============================================================================

/** Minutes past local midnight for `now` in the given IANA timezone. */
export function getLocalMinutes(now: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    // Intl renders midnight as "24" in some ICU versions.
    return (hour % 24) * 60 + minute;
  } catch {
    // An invalid timezone must not stop the run; fall back to server local time.
    return now.getHours() * 60 + now.getMinutes();
  }
}

function parseTimeToMinutes(value: string): number {
  const match = TIME_PATTERN.exec(value);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * True when the recipient's local clock falls inside the do-not-disturb window.
 * Windows that cross midnight (the common 21:00 → 08:00 case) are handled by
 * treating the range as a union rather than an interval.
 */
export function isWithinQuietHours(
  now: Date,
  timeZone: string,
  quietHours: NotificationPolicy["quietHours"]
): boolean {
  if (!quietHours.enabled) return false;

  const start = parseTimeToMinutes(quietHours.start);
  const end = parseTimeToMinutes(quietHours.end);
  if (start === end) return false; // Zero-length window: never quiet.

  const current = getLocalMinutes(now, timeZone);
  return start < end
    ? current >= start && current < end
    : current >= start || current < end;
}

// ============================================================================
// Reservation keys
// ============================================================================

export type NoticeKind =
  | "rent_reminder"
  | "overdue_notice"
  | "lease_expiry"
  | "invoice_delivery";

/**
 * Stable identity for "this exact notice, once".
 *
 * The slot index — not the date — is what makes the key stable: a run that
 * catches up a few hours late still produces the key the on-time run would
 * have, so the unique index on the communication log rejects it as a duplicate
 * instead of sending a second copy.
 */
export function buildDedupeKey(
  kind: NoticeKind,
  subjectId: string,
  slotIndex: number,
  recipientId?: string
): string {
  const parts = [kind, subjectId, `s${slotIndex}`];
  if (recipientId) parts.push(recipientId);
  return parts.join(":");
}
