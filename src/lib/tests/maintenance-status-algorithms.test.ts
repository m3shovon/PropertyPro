import assert from "node:assert/strict";
import test from "node:test";
import { MaintenancePriority, MaintenanceStatus } from "@/types";
import {
  appendMaintenanceNote,
  checkTransition,
  isTerminalStatus,
  MAX_NOTES_LENGTH,
  noteAuthorName,
  normalizeMaintenanceAction,
} from "@/lib/maintenance/status-transitions";
import {
  buildOverdueConditions,
  getDaysOverdue,
  OPEN_STATUSES,
  OVERDUE_SLA_DAYS,
} from "@/lib/maintenance/overdue";

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

// ============================================================================
// Action names
// ============================================================================

test("legacy action aliases resolve to the same canonical action", () => {
  assert.equal(normalizeMaintenanceAction("startWork"), "start");
  assert.equal(normalizeMaintenanceAction("start"), "start");
  assert.equal(normalizeMaintenanceAction("  COMPLETE "), "complete");
  assert.equal(normalizeMaintenanceAction("reassign"), "reassign");
});

test("unknown or non-string actions are rejected rather than defaulted", () => {
  assert.equal(normalizeMaintenanceAction("delete"), null);
  assert.equal(normalizeMaintenanceAction(""), null);
  assert.equal(normalizeMaintenanceAction(undefined), null);
  assert.equal(normalizeMaintenanceAction({ action: "start" }), null);
});

// ============================================================================
// Transitions
// ============================================================================

test("work cannot be completed on a request that was never started", () => {
  const check = checkTransition("complete", MaintenanceStatus.SUBMITTED);
  assert.equal(check.allowed, false);
  assert.match(check.reason!, /in progress/i);
});

test("the happy path walks submitted -> assigned -> in progress -> completed", () => {
  const assign = checkTransition("assign", MaintenanceStatus.SUBMITTED);
  assert.equal(assign.nextStatus, MaintenanceStatus.ASSIGNED);

  const start = checkTransition("start", MaintenanceStatus.ASSIGNED);
  assert.equal(start.nextStatus, MaintenanceStatus.IN_PROGRESS);

  const complete = checkTransition("complete", MaintenanceStatus.IN_PROGRESS);
  assert.equal(complete.nextStatus, MaintenanceStatus.COMPLETED);
});

test("terminal requests accept no further transitions", () => {
  for (const status of [
    MaintenanceStatus.COMPLETED,
    MaintenanceStatus.CANCELLED,
  ]) {
    assert.equal(isTerminalStatus(status), true);
    for (const action of ["assign", "reassign", "start", "complete", "cancel"] as const) {
      assert.equal(
        checkTransition(action, status).allowed,
        false,
        `${action} should be refused from ${status}`
      );
    }
  }
});

test("reassignment is allowed from assigned but re-running other actions is not", () => {
  assert.equal(
    checkTransition("assign", MaintenanceStatus.ASSIGNED).allowed,
    true
  );
  assert.equal(
    checkTransition("reassign", MaintenanceStatus.IN_PROGRESS).allowed,
    true
  );

  // Starting an already-started request is reported, not silently accepted.
  const restart = checkTransition("start", MaintenanceStatus.IN_PROGRESS);
  assert.equal(restart.allowed, false);
});

test("cancel is available from every open status and only those", () => {
  for (const status of OPEN_STATUSES) {
    const check = checkTransition("cancel", status);
    assert.equal(check.allowed, true, `cancel should be allowed from ${status}`);
    assert.equal(check.nextStatus, MaintenanceStatus.CANCELLED);
  }
});

// ============================================================================
// Note log
// ============================================================================

test("notes accumulate as a timestamped log rather than overwriting", () => {
  const first = appendMaintenanceNote(undefined, "arrived on site", {
    authorName: "Dana",
    timestamp: new Date("2026-01-01T10:00:00Z"),
  });
  const second = appendMaintenanceNote(first, "part ordered", {
    authorName: "Dana",
    timestamp: new Date("2026-01-01T11:00:00Z"),
  });

  assert.equal(second.split("\n").length, 2);
  assert.match(second, /arrived on site/);
  assert.match(second, /part ordered/);
  assert.match(second, /\[2026-01-01T11:00:00\.000Z\] Dana: part ordered/);
});

test("the note log stays inside the schema cap by dropping the oldest entries", () => {
  let notes: string | undefined;
  for (let i = 0; i < 60; i += 1) {
    notes = appendMaintenanceNote(notes, "x".repeat(900), {
      authorName: "Dana",
      timestamp: new Date("2026-01-01T10:00:00Z"),
    });
  }

  // Unbounded appending against a fixed maxlength used to make every
  // subsequent save fail validation.
  assert.ok(notes!.length <= MAX_NOTES_LENGTH);
  assert.ok(notes!.length > 0);
});

test("a single oversized note is truncated instead of blowing the cap", () => {
  const notes = appendMaintenanceNote(undefined, "y".repeat(5000), {
    authorName: "Dana",
  });
  assert.ok(notes.length <= MAX_NOTES_LENGTH);
});

test("note authors fall back to email, then to a generic label", () => {
  assert.equal(noteAuthorName({ firstName: "Ada", lastName: "Lovelace" }), "Ada Lovelace");
  assert.equal(noteAuthorName({ email: "ada@example.com" }), "ada@example.com");
  assert.equal(noteAuthorName({}), "User");
  // A missing surname must not leak a trailing space or "undefined".
  assert.equal(noteAuthorName({ firstName: "Ada" }), "Ada");
});

// ============================================================================
// Overdue / SLA
// ============================================================================

test("overdue is measured against the priority's own SLA", () => {
  // A medium-priority request has 7 days; 6 days in it is not yet overdue.
  assert.equal(
    getDaysOverdue(daysAgo(6), MaintenancePriority.MEDIUM, MaintenanceStatus.SUBMITTED),
    0
  );
  assert.equal(
    getDaysOverdue(daysAgo(10), MaintenancePriority.MEDIUM, MaintenanceStatus.SUBMITTED),
    3
  );
  // An emergency has one day, so the same age is far more overdue.
  assert.equal(
    getDaysOverdue(daysAgo(10), MaintenancePriority.EMERGENCY, MaintenanceStatus.SUBMITTED),
    9
  );
});

test("closed requests are never overdue", () => {
  for (const status of [MaintenanceStatus.COMPLETED, MaintenanceStatus.CANCELLED]) {
    assert.equal(
      getDaysOverdue(daysAgo(400), MaintenancePriority.EMERGENCY, status),
      0
    );
  }
});

test("missing or unparseable inputs report zero rather than NaN", () => {
  assert.equal(getDaysOverdue(undefined, MaintenancePriority.LOW, MaintenanceStatus.SUBMITTED), 0);
  assert.equal(getDaysOverdue(daysAgo(30), undefined, MaintenanceStatus.SUBMITTED), 0);
  assert.equal(getDaysOverdue(daysAgo(30), MaintenancePriority.LOW, undefined), 0);
  assert.equal(
    getDaysOverdue("not-a-date", MaintenancePriority.LOW, MaintenanceStatus.SUBMITTED),
    0
  );
});

test("the overdue query and the per-row day count agree on the boundary", () => {
  const now = new Date();
  const [statusCondition, priorityCondition] = buildOverdueConditions(now) as any[];

  // Every priority is represented, so no priority silently escapes the filter.
  const branches = priorityCondition.$or;
  assert.equal(branches.length, Object.keys(OVERDUE_SLA_DAYS).length);

  for (const branch of branches) {
    const sla = OVERDUE_SLA_DAYS[branch.priority as MaintenancePriority];
    const cutoff = branch.createdAt.$lt as Date;

    // A request created exactly at the cutoff is not yet overdue by either
    // measure; one created before it is overdue by both. Both measures are
    // taken against the same `now` the query was built from — that is the
    // whole point of the shared clock.
    assert.equal(
      getDaysOverdue(cutoff, branch.priority, MaintenanceStatus.SUBMITTED, now),
      0
    );
    assert.ok(
      getDaysOverdue(
        new Date(cutoff.getTime() - DAY_MS),
        branch.priority,
        MaintenanceStatus.SUBMITTED,
        now
      ) > 0,
      `priority ${branch.priority} (SLA ${sla}d) should be overdue past its cutoff`
    );
  }

  // Only open requests are considered, matching getDaysOverdue.
  assert.deepEqual(statusCondition, { status: { $in: OPEN_STATUSES } });
});
