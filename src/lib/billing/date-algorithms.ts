/** Calendar-safe billing date algorithms. All dates use the app's local time. */

function normalizedBillingDay(dayOfMonth: number): number {
  if (!Number.isFinite(dayOfMonth)) return 1;
  return Math.min(31, Math.max(1, Math.trunc(dayOfMonth)));
}

export function getMonthlyDueDate(
  monthAnchor: Date,
  dayOfMonth: number
): Date {
  const year = monthAnchor.getFullYear();
  const month = monthAnchor.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(
    year,
    month,
    Math.min(normalizedBillingDay(dayOfMonth), lastDay),
    0,
    0,
    0,
    0
  );
}

export function getNextMonthlyDueDate(
  currentDueDate: Date,
  dayOfMonth: number
): Date {
  const nextMonth = new Date(
    currentDueDate.getFullYear(),
    currentDueDate.getMonth() + 1,
    1
  );
  return getMonthlyDueDate(nextMonth, dayOfMonth);
}

function isSameCalendarMonth(first: Date, second: Date): boolean {
  return (
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth()
  );
}

/**
 * Return one canonical rent due date for every occupied calendar month.
 * Partial move-in and move-out months use the contract boundary when the
 * configured rent day falls outside the occupied portion of that month.
 */
export function getLeaseRentDueDates(
  startDate: Date,
  endDate: Date,
  dayOfMonth: number
): Date[] {
  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    endDate < startDate
  ) {
    return [];
  }

  const dueDates: Date[] = [];
  let regularDueDate = getMonthlyDueDate(startDate, dayOfMonth);

  if (regularDueDate < startDate) {
    dueDates.push(new Date(startDate));
    regularDueDate = getNextMonthlyDueDate(regularDueDate, dayOfMonth);
  }

  while (regularDueDate <= endDate) {
    dueDates.push(new Date(regularDueDate));
    regularDueDate = getNextMonthlyDueDate(regularDueDate, dayOfMonth);
  }

  if (dueDates.length === 0) {
    dueDates.push(new Date(startDate));
  }

  const finalDueDate = dueDates[dueDates.length - 1];
  if (!isSameCalendarMonth(finalDueDate, endDate)) {
    dueDates.push(new Date(endDate));
  }

  return dueDates;
}

export function calculateProratedMonthlyRent(
  monthlyRent: number,
  startDate: Date,
  endDate: Date,
  dueDate: Date,
  enabled: boolean,
  roundingMethod: "round" | "floor" | "ceil" = "round"
): number {
  if (!enabled) {
    return monthlyRent;
  }

  const isFirstMonth = isSameCalendarMonth(dueDate, startDate);
  const isLastMonth = isSameCalendarMonth(dueDate, endDate);
  if (!isFirstMonth && !isLastMonth) {
    return monthlyRent;
  }

  const daysInMonth = new Date(
    dueDate.getFullYear(),
    dueDate.getMonth() + 1,
    0
  ).getDate();
  const firstOccupiedDay = isFirstMonth ? startDate.getDate() : 1;
  const lastOccupiedDay = isLastMonth
    ? Math.min(endDate.getDate(), daysInMonth)
    : daysInMonth;
  const daysOccupied = Math.max(lastOccupiedDay - firstOccupiedDay + 1, 0);
  const proratedAmount = (monthlyRent / daysInMonth) * daysOccupied;

  if (roundingMethod === "floor") return Math.floor(proratedAmount);
  if (roundingMethod === "ceil") return Math.ceil(proratedAmount);
  return Math.round(proratedAmount * 100) / 100;
}

/**
 * Count complete or partial contract months without returning zero for a valid
 * same-month lease or undercounting a Jan 1-Dec 31 term as eleven months.
 */
export function calculateLeaseDurationMonths(
  startDate: Date,
  endDate: Date
): number {
  if (endDate <= startDate) return 0;

  const calendarDifference =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    (endDate.getMonth() - startDate.getMonth());
  const anniversaryMonth = new Date(
    startDate.getFullYear(),
    startDate.getMonth() + calendarDifference,
    1
  );
  const anniversary = getMonthlyDueDate(
    anniversaryMonth,
    startDate.getDate()
  );
  const endCalendarDay = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate()
  );
  const includesPartialMonth = endCalendarDay > anniversary;

  return Math.max(1, calendarDifference + (includesPartialMonth ? 1 : 0));
}
