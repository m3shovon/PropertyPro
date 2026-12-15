import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateProratedMonthlyRent,
  calculateLeaseDurationMonths,
  getLeaseRentDueDates,
  getMonthlyDueDate,
  getNextMonthlyDueDate,
} from "@/lib/billing/date-algorithms";

test("monthly due dates clamp day 31 to each calendar month", () => {
  const january = getMonthlyDueDate(new Date(2024, 0, 15), 31);
  const february = getNextMonthlyDueDate(january, 31);
  const march = getNextMonthlyDueDate(february, 31);

  assert.deepEqual(
    [january.getMonth(), january.getDate()],
    [0, 31]
  );
  assert.deepEqual(
    [february.getMonth(), february.getDate()],
    [1, 29]
  );
  assert.deepEqual([march.getMonth(), march.getDate()], [2, 31]);
});

test("billing day input is constrained to the supported 1-31 range", () => {
  assert.equal(getMonthlyDueDate(new Date(2025, 3, 10), 0).getDate(), 1);
  assert.equal(getMonthlyDueDate(new Date(2025, 3, 10), 99).getDate(), 30);
});

test("lease duration counts full and partial calendar months", () => {
  assert.equal(
    calculateLeaseDurationMonths(new Date(2025, 0, 1), new Date(2025, 0, 31)),
    1
  );
  assert.equal(
    calculateLeaseDurationMonths(
      new Date(2025, 0, 1),
      new Date(2025, 11, 31)
    ),
    12
  );
  assert.equal(
    calculateLeaseDurationMonths(
      new Date(2025, 0, 15, 10, 30),
      new Date(2025, 1, 15, 18, 45)
    ),
    1
  );
});

test("rent schedules include partial first and final calendar months", () => {
  const dates = getLeaseRentDueDates(
    new Date(2026, 0, 15),
    new Date(2026, 2, 10),
    30
  );

  assert.deepEqual(
    dates.map((date) => [date.getMonth(), date.getDate()]),
    [
      [0, 30],
      [1, 28],
      [2, 10],
    ]
  );
  assert.deepEqual(
    getLeaseRentDueDates(
      new Date(2026, 0, 1),
      new Date(2026, 0, 15),
      30
    ).map((date) => date.getDate()),
    [1]
  );
});

test("rent proration accounts for both boundaries of a short lease", () => {
  assert.equal(
    calculateProratedMonthlyRent(
      3100,
      new Date(2026, 0, 15),
      new Date(2026, 0, 20),
      new Date(2026, 0, 15),
      true
    ),
    600
  );
  assert.equal(
    calculateProratedMonthlyRent(
      3000,
      new Date(2026, 0, 1),
      new Date(2026, 1, 10),
      new Date(2026, 1, 10),
      true
    ),
    1071.43
  );
});
