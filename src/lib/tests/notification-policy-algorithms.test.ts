import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_NOTIFICATION_POLICY,
  buildDedupeKey,
  getOverdueSlot,
  getReminderSlot,
  isSlotDeliverable,
  isWithinQuietHours,
  normalizeDayOffsets,
  resolveNotificationPolicy,
} from "@/lib/notifications/policy";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const dueDate = new Date("2026-07-15T09:00:00.000Z");

function at(offsetDays: number, offsetHours = 0): Date {
  return new Date(dueDate.getTime() + offsetDays * DAY + offsetHours * HOUR);
}

// ============================================================================
// Policy resolution
// ============================================================================

test("a settings document written before the policy existed reads as defaults", () => {
  assert.deepEqual(resolveNotificationPolicy(undefined), DEFAULT_NOTIFICATION_POLICY);
  assert.deepEqual(resolveNotificationPolicy({}), DEFAULT_NOTIFICATION_POLICY);
});

test("out-of-range values are clamped rather than trusted", () => {
  const policy = resolveNotificationPolicy({
    maxEmailsPerRun: 999999,
    backfillGraceHours: 0,
    minimumBalance: -5,
    overdueNotices: { repeatEveryDays: 0, maxNotices: 500 },
    quietHours: { start: "25:00", end: "08:00" },
  });

  assert.equal(policy.maxEmailsPerRun, 5000);
  assert.equal(policy.backfillGraceHours, 1);
  assert.equal(policy.minimumBalance, DEFAULT_NOTIFICATION_POLICY.minimumBalance);
  assert.equal(policy.overdueNotices.repeatEveryDays, 1);
  assert.equal(policy.overdueNotices.maxNotices, 50);
  assert.equal(policy.quietHours.start, DEFAULT_NOTIFICATION_POLICY.quietHours.start);
});

test("day lists are de-duplicated, ordered and capped", () => {
  assert.deepEqual(normalizeDayOffsets([1, 3, 3, 7, -2, 1.5], [7]), [7, 3, 1]);
  assert.equal(
    normalizeDayOffsets(Array.from({ length: 40 }, (_, i) => i + 1), [7]).length,
    12
  );
  assert.deepEqual(normalizeDayOffsets("nope", [7, 1]), [7, 1]);
});

// ============================================================================
// Backfill guard — the reason a cron outage cannot produce a blast
// ============================================================================

test("a slot older than the grace window is dropped, not queued", () => {
  const slot = new Date("2026-07-01T09:00:00.000Z");
  assert.equal(isSlotDeliverable(slot, new Date("2026-07-01T20:00:00.000Z"), 24), true);
  assert.equal(isSlotDeliverable(slot, new Date("2026-07-03T09:00:00.000Z"), 24), false);
  // A slot that has not arrived yet is never deliverable.
  assert.equal(isSlotDeliverable(slot, new Date("2026-06-30T09:00:00.000Z"), 24), false);
});

// ============================================================================
// Rent reminders
// ============================================================================

test("a reminder fires once per configured offset, not every day", () => {
  const daysBefore = [7, 3, 1];

  // Nothing before the first offset arrives.
  assert.equal(getReminderSlot(dueDate, at(-9), daysBefore, 24), null);

  const first = getReminderSlot(dueDate, at(-7), daysBefore, 24);
  assert.equal(first?.index, 1);

  // Day -5 sits between offsets: the day-7 slot is now two days stale, so
  // nothing is due. This is what stops a daily stream of reminders.
  assert.equal(getReminderSlot(dueDate, at(-5), daysBefore, 24), null);

  assert.equal(getReminderSlot(dueDate, at(-3), daysBefore, 24)?.index, 2);
  assert.equal(getReminderSlot(dueDate, at(-1), daysBefore, 24)?.index, 3);
});

test("a run delayed by a few hours still sends that day's reminder", () => {
  const slot = getReminderSlot(dueDate, at(-7, 6), [7, 3, 1], 24);
  assert.equal(slot?.index, 1);
});

test("no reminder offsets means no reminders", () => {
  assert.equal(getReminderSlot(dueDate, at(-1), [], 24), null);
});

// ============================================================================
// Overdue escalation
// ============================================================================

const overdue = { startAfterDays: 1, repeatEveryDays: 7, maxNotices: 4 };

test("overdue notices escalate on a ladder and then stop", () => {
  // Grace period before the first notice.
  assert.equal(getOverdueSlot(dueDate, at(0), overdue, 24), null);

  assert.equal(getOverdueSlot(dueDate, at(1), overdue, 24)?.index, 1);
  assert.equal(getOverdueSlot(dueDate, at(8), overdue, 24)?.index, 2);
  assert.equal(getOverdueSlot(dueDate, at(15), overdue, 24)?.index, 3);
  assert.equal(getOverdueSlot(dueDate, at(22), overdue, 24)?.index, 4);

  // The ladder is exhausted: an unpaid invoice stops generating notices
  // instead of emailing the tenant forever.
  assert.equal(getOverdueSlot(dueDate, at(29), overdue, 24), null);
  assert.equal(getOverdueSlot(dueDate, at(120), overdue, 24), null);
});

test("days between ladder steps produce nothing", () => {
  // The regression this whole change exists for: day 2, 3, 4 … must not each
  // send their own copy of the same notice.
  //
  // Day 2 is the one exception and it is not a duplicate: the day-1 slot is
  // still inside the 24h catch-up window, so a scheduler that missed day 1
  // recovers. It recovers as slot 1 — the same reservation key day 1 would
  // have used — so if day 1 did send, the log rejects it.
  const catchUp = getOverdueSlot(dueDate, at(2), overdue, 24);
  assert.equal(catchUp?.index, 1);
  assert.equal(
    buildDedupeKey("overdue_notice", "inv1", catchUp!.index),
    buildDedupeKey(
      "overdue_notice",
      "inv1",
      getOverdueSlot(dueDate, at(1), overdue, 24)!.index
    )
  );

  // Beyond the catch-up window nothing is due until the next rung.
  for (const day of [3, 4, 5, 6, 7]) {
    assert.equal(
      getOverdueSlot(dueDate, at(day), overdue, 24),
      null,
      `day ${day} should not produce a notice`
    );
  }
});

test("the slot index is stable within its own day so a late catch-up cannot duplicate", () => {
  const onTime = getOverdueSlot(dueDate, at(8), overdue, 24);
  const late = getOverdueSlot(dueDate, at(8, 10), overdue, 24);
  assert.equal(onTime?.index, late?.index);
  assert.equal(
    buildDedupeKey("overdue_notice", "inv1", onTime!.index),
    buildDedupeKey("overdue_notice", "inv1", late!.index)
  );
});

test("an unlimited ladder keeps going when maxNotices is zero", () => {
  const unlimited = { startAfterDays: 1, repeatEveryDays: 7, maxNotices: 0 };
  assert.equal(getOverdueSlot(dueDate, at(29), unlimited, 24)?.index, 5);
  assert.equal(getOverdueSlot(dueDate, at(365), unlimited, 24)?.index, 53);
});

// ============================================================================
// Quiet hours
// ============================================================================

const quiet = { enabled: true, start: "21:00", end: "08:00" };

test("a window crossing midnight is treated as a union, not an interval", () => {
  // 23:30 UTC and 02:00 UTC both fall inside 21:00 → 08:00.
  assert.equal(isWithinQuietHours(new Date("2026-07-15T23:30:00Z"), "UTC", quiet), true);
  assert.equal(isWithinQuietHours(new Date("2026-07-15T02:00:00Z"), "UTC", quiet), true);
  assert.equal(isWithinQuietHours(new Date("2026-07-15T12:00:00Z"), "UTC", quiet), false);
  assert.equal(isWithinQuietHours(new Date("2026-07-15T20:59:00Z"), "UTC", quiet), false);
});

test("quiet hours follow the recipient's timezone, not the server's", () => {
  // 14:00 UTC is 10:00 in New York (awake) and 02:00 the next day in Tokyo.
  const noonUtc = new Date("2026-07-15T14:00:00Z");
  assert.equal(isWithinQuietHours(noonUtc, "America/New_York", quiet), false);
  assert.equal(isWithinQuietHours(noonUtc, "Asia/Tokyo", quiet), true);
});

test("an unknown timezone does not stop a run", () => {
  assert.doesNotThrow(() =>
    isWithinQuietHours(new Date("2026-07-15T14:00:00Z"), "Not/AZone", quiet)
  );
});

test("quiet hours can be switched off entirely", () => {
  assert.equal(
    isWithinQuietHours(new Date("2026-07-15T23:30:00Z"), "UTC", {
      ...quiet,
      enabled: false,
    }),
    false
  );
});

// ============================================================================
// Reservation keys
// ============================================================================

test("dedupe keys separate kind, subject, slot and recipient", () => {
  assert.notEqual(
    buildDedupeKey("rent_reminder", "inv1", 1),
    buildDedupeKey("overdue_notice", "inv1", 1)
  );
  assert.notEqual(
    buildDedupeKey("overdue_notice", "inv1", 1),
    buildDedupeKey("overdue_notice", "inv1", 2)
  );
  assert.notEqual(
    buildDedupeKey("lease_expiry", "lease1", 1, "userA"),
    buildDedupeKey("lease_expiry", "lease1", 1, "userB")
  );
});
