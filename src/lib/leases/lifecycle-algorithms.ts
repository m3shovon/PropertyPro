import { InvoiceStatus, LeaseStatus, PropertyStatus } from "@/types";

export const UNIT_RESERVING_LEASE_STATUSES = [
  LeaseStatus.ACTIVE,
  LeaseStatus.PENDING,
  LeaseStatus.PENDING_SIGNATURE,
] as const;

const ALLOWED_STATUS_TRANSITIONS: Record<LeaseStatus, LeaseStatus[]> = {
  [LeaseStatus.DRAFT]: [
    LeaseStatus.PENDING,
    LeaseStatus.PENDING_SIGNATURE,
    LeaseStatus.ACTIVE,
  ],
  [LeaseStatus.PENDING]: [
    LeaseStatus.DRAFT,
    LeaseStatus.PENDING_SIGNATURE,
    LeaseStatus.ACTIVE,
    LeaseStatus.TERMINATED,
  ],
  [LeaseStatus.PENDING_SIGNATURE]: [
    LeaseStatus.DRAFT,
    LeaseStatus.PENDING,
    LeaseStatus.ACTIVE,
    LeaseStatus.TERMINATED,
  ],
  [LeaseStatus.ACTIVE]: [LeaseStatus.TERMINATED, LeaseStatus.EXPIRED],
  // An expired lease can still be terminated: it records an early/actual
  // move-out on a tenancy the calendar already closed, and it is the only
  // management action left for a lease that overran its end date.
  [LeaseStatus.EXPIRED]: [LeaseStatus.TERMINATED],
  [LeaseStatus.TERMINATED]: [],
  [LeaseStatus.RENEWED]: [],
};

// Every status a manager may end with the termination workflow. TERMINATED is
// handled separately (retrying a partially failed cascade), and RENEWED leases
// were already closed by their renewal.
export const LEASE_TERMINABLE_STATUSES = [
  LeaseStatus.ACTIVE,
  LeaseStatus.EXPIRED,
  LeaseStatus.PENDING,
  LeaseStatus.PENDING_SIGNATURE,
] as const;

export function isLeaseTerminableStatus(status: LeaseStatus): boolean {
  return (LEASE_TERMINABLE_STATUSES as readonly LeaseStatus[]).includes(
    status
  );
}

// A lease may be signed only while it is still a draft or explicitly waiting
// for a signature. PENDING is an activation state, not an e-sign entry point.
export const LEASE_SIGNABLE_STATUSES = [
  LeaseStatus.DRAFT,
  LeaseStatus.PENDING_SIGNATURE,
] as const;

// These statuses represent canonical invoice records that must continue to
// agree with the lease that generated them. PAID is included: settled charges
// are immutable accounting history even though they no longer have a balance.
export const LEASE_BILLING_LOCK_INVOICE_STATUSES = [
  InvoiceStatus.SCHEDULED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
  InvoiceStatus.PAID,
] as const;

// The subset above that actually freezes a lease's billing-critical fields.
// An ISSUED or OVERDUE invoice has been presented to the tenant, and
// PARTIAL/PAID has money applied to it — rewriting the lease underneath those
// would falsify a document someone is holding. SCHEDULED is deliberately NOT
// here: a schedule nobody has been billed for yet is an internal forecast that
// can be rebuilt, so it must not make an unpaid lease permanently uneditable.
export const LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
  InvoiceStatus.PAID,
] as const;

// Scheduled-but-unbilled charges. Editing a lease's terms rebuilds exactly
// these so the forecast keeps matching the lease it came from.
export const LEASE_REBUILDABLE_INVOICE_STATUSES = [
  InvoiceStatus.SCHEDULED,
] as const;

// Statuses whose lease already owns a generated invoice schedule.
//
// ACTIVE is obvious. PENDING is the one that is easy to miss, and getting it
// wrong is expensive: a lease activated ahead of its start date generates its
// WHOLE schedule and only then parks at PENDING until the cron activates it, so
// it carries invoices while looking pre-billing. Editing such a lease without
// rebuilding leaves invoices describing the lease as it used to be — the old
// rent, the old dates, the old tenant denormalized onto every row — and
// activation does not repair them, because the (leaseId, category, dueDate)
// idempotency guard reads the stale rows as periods already billed and skips
// their replacements.
//
// DRAFT and PENDING_SIGNATURE genuinely have no invoices yet: generation
// happens at activation, which is what turns them into one of the two below.
export const LEASE_SCHEDULE_BEARING_STATUSES = [
  LeaseStatus.ACTIVE,
  LeaseStatus.PENDING,
] as const;

/** True when the lease has already had its invoice schedule generated. */
export function hasGeneratedInvoiceSchedule(status: LeaseStatus): boolean {
  return (LEASE_SCHEDULE_BEARING_STATUSES as readonly LeaseStatus[]).includes(
    status
  );
}

// Ending a lease voids only the unpaid remainder of future charges. PARTIAL is
// intentionally included; amountPaid/paymentIds remain untouched while the
// remaining balance is cancelled. PAID invoices are never cancelled.
export const ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES = [
  InvoiceStatus.SCHEDULED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
] as const;

export const BILLING_CRITICAL_LEASE_FIELDS = [
  "propertyId",
  "unitId",
  "tenantId",
  "startDate",
  "endDate",
  "terms",
] as const;

type BillingCriticalLeaseField =
  (typeof BILLING_CRITICAL_LEASE_FIELDS)[number];

// Which unit a lease occupies, and for whom, is the anchor the whole lifecycle
// hangs off: unit.currentLeaseId, unit.currentTenantId, the property status
// rollup, and the tenant's move-in mirror all point back here. Re-pointing them
// once a lease has claimed (or released) a unit would leave every one of those
// references describing a lease that no longer exists at that address, so they
// are frozen from activation onwards — the correct move is a new lease.
export const LEASE_IDENTITY_FIELDS = [
  "propertyId",
  "unitId",
  "tenantId",
] as const;

type LeaseIdentityField = (typeof LEASE_IDENTITY_FIELDS)[number];

// Statuses in which the identity fields above are frozen: ACTIVE holds a live
// unit claim, TERMINATED/EXPIRED are historical records of one, and PENDING is
// a claim waiting on its start date.
//
// PENDING belongs here because of what it already owns, not what it looks like.
// A lease activated ahead of its start date has generated its invoice schedule
// and (when it carries a deposit) its SecurityDeposit tracker, and both
// denormalize tenantId/propertyId/unitId onto every row. Re-pointing the lease
// left those describing the wrong tenant or the wrong home: the schedule
// rebuild regenerates invoices, but nothing re-points a deposit tracker, and
// activation will not repair the rest. Swapping who or where a signed lease is
// for is a new lease, which is why PENDING is terminable.
export const LEASE_IDENTITY_FROZEN_STATUSES = [
  LeaseStatus.ACTIVE,
  LeaseStatus.PENDING,
  LeaseStatus.TERMINATED,
  LeaseStatus.EXPIRED,
] as const;

// A lease may be deleted while it is still a draft, or once it has ended.
// ACTIVE/PENDING/PENDING_SIGNATURE leases hold a unit reservation, so they must
// be terminated first — otherwise the unit stays occupied by a lease nobody can
// see any more.
export const LEASE_DELETABLE_STATUSES = [
  LeaseStatus.DRAFT,
  LeaseStatus.TERMINATED,
  LeaseStatus.EXPIRED,
] as const;

export function isLeaseDeletableStatus(status: LeaseStatus): boolean {
  return (LEASE_DELETABLE_STATUSES as readonly LeaseStatus[]).includes(status);
}

export function areLeaseIdentityFieldsFrozen(status: LeaseStatus): boolean {
  return (
    LEASE_IDENTITY_FROZEN_STATUSES as readonly LeaseStatus[]
  ).includes(status);
}

/** True once the lease's charges are settled history rather than a forecast. */
export function isLeaseEndedStatus(status: LeaseStatus): boolean {
  return (
    status === LeaseStatus.TERMINATED || status === LeaseStatus.EXPIRED
  );
}

/**
 * A lease stays editable through its whole life, including after it has ended —
 * an ended lease is a record, and records sometimes need correcting (a wrong
 * note, a misfiled document, a typo'd term). Only RENEWED is closed: that lease
 * was superseded by its successor and editing it would fork the renewal chain.
 *
 * Editable does not mean unconditionally editable: the route still refuses to
 * re-point a live or ended lease's unit/tenant, and refuses billing-critical
 * changes once invoices have been issued or paid.
 */
export function isLeaseEditableStatus(status: LeaseStatus): boolean {
  return status !== LeaseStatus.RENEWED;
}

function normalizeComparableValue(value: unknown): unknown {
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(normalizeComparableValue);

  if (value && typeof value === "object") {
    const valueWithToObject = value as { toObject?: () => unknown };
    if (typeof valueWithToObject.toObject === "function") {
      return normalizeComparableValue(valueWithToObject.toObject());
    }

    const valueWithToHexString = value as { toHexString?: () => string };
    if (typeof valueWithToHexString.toHexString === "function") {
      return valueWithToHexString.toHexString();
    }

    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, nested]) => [
        key,
        normalizeComparableValue(nested),
      ])
    );
  }

  return value;
}

function partialValueChanged(current: unknown, update: unknown): boolean {
  if (update instanceof Date) {
    const currentDate =
      current instanceof Date ? current : new Date(String(current));
    return currentDate.getTime() !== update.getTime();
  }

  if (Array.isArray(update)) {
    return (
      JSON.stringify(normalizeComparableValue(current)) !==
      JSON.stringify(normalizeComparableValue(update))
    );
  }

  if (update && typeof update === "object") {
    return Object.entries(update as Record<string, unknown>).some(
      ([key, nestedUpdate]) =>
        partialValueChanged(
          (current as Record<string, unknown> | null | undefined)?.[key],
          nestedUpdate
        )
    );
  }

  const normalizedCurrent = normalizeComparableValue(current);
  return String(normalizedCurrent ?? "") !== String(update ?? "");
}

/**
 * Return only billing-critical fields whose supplied values actually differ.
 * Update payloads are partial, so omitted nested term fields are ignored.
 */
export function getChangedBillingCriticalLeaseFields(
  currentLease: Record<string, unknown>,
  updates: Record<string, unknown>
): BillingCriticalLeaseField[] {
  return BILLING_CRITICAL_LEASE_FIELDS.filter(
    (field) =>
      Object.prototype.hasOwnProperty.call(updates, field) &&
      partialValueChanged(currentLease[field], updates[field])
  );
}

/**
 * Return only the identity fields whose supplied values actually differ, using
 * the same partial-payload comparison as the billing-critical check so an edit
 * form that always echoes propertyId/unitId/tenantId back is not mistaken for
 * an attempt to move the lease.
 */
export function getChangedLeaseIdentityFields(
  currentLease: Record<string, unknown>,
  updates: Record<string, unknown>
): LeaseIdentityField[] {
  return LEASE_IDENTITY_FIELDS.filter(
    (field) =>
      Object.prototype.hasOwnProperty.call(updates, field) &&
      partialValueChanged(currentLease[field], updates[field])
  );
}

export function getAllowedLeaseStatusTransitions(
  status: LeaseStatus
): LeaseStatus[] {
  return [...(ALLOWED_STATUS_TRANSITIONS[status] ?? [])];
}

export function isLeaseSignableStatus(status: LeaseStatus): boolean {
  return (LEASE_SIGNABLE_STATUSES as readonly LeaseStatus[]).includes(status);
}

export function isLeaseStatusTransitionAllowed(
  fromStatus: LeaseStatus,
  toStatus: LeaseStatus
): boolean {
  return (
    fromStatus === toStatus ||
    getAllowedLeaseStatusTransitions(fromStatus).includes(toStatus)
  );
}

export function leasePeriodsOverlap(
  firstStart: Date,
  firstEnd: Date,
  secondStart: Date,
  secondEnd: Date
): boolean {
  return firstStart <= secondEnd && firstEnd >= secondStart;
}

export function isFutureCalendarDate(date: Date, now = new Date()): boolean {
  const candidateDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return candidateDay > today;
}

export function isPastCalendarDate(date: Date, now = new Date()): boolean {
  const candidateDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return candidateDay < today;
}

/**
 * The termination date is a management decision, not a constrained value: a
 * manager may backdate a move-out that already happened, end an overrun lease
 * after its printed end date, or schedule a future end. The only thing that can
 * make it wrong is not being a date at all. (Future dates on an active lease
 * schedule the termination; everything else takes effect immediately.)
 */
export function getTerminationDateError(terminationDate: Date): string | null {
  if (Number.isNaN(terminationDate.getTime())) {
    return "Invalid termination date";
  }

  return null;
}

export function getEndedLeaseCutoff(
  status: LeaseStatus,
  terminatedDate: Date | null | undefined,
  endDate: Date | null | undefined,
  now = new Date()
): Date {
  if (status === LeaseStatus.TERMINATED) {
    return terminatedDate ?? endDate ?? now;
  }

  return endDate ?? now;
}

export function shouldSynchronizeLeaseOccupancy(
  status: LeaseStatus,
  occupancyModified: boolean
): boolean {
  return (
    occupancyModified &&
    [LeaseStatus.ACTIVE, LeaseStatus.TERMINATED, LeaseStatus.EXPIRED].includes(
      status
    )
  );
}

export function calculatePropertyStatusFromUnits(
  statuses: Array<string | undefined>,
  fallback: PropertyStatus
): PropertyStatus {
  const valid = statuses.filter((status): status is PropertyStatus =>
    Object.values(PropertyStatus).includes(status as PropertyStatus)
  );
  if (valid.length === 0) return fallback;
  if (valid.every((status) => status === PropertyStatus.OCCUPIED)) {
    return PropertyStatus.OCCUPIED;
  }
  if (valid.every((status) => status === PropertyStatus.UNAVAILABLE)) {
    return PropertyStatus.UNAVAILABLE;
  }
  if (
    valid.includes(PropertyStatus.MAINTENANCE) &&
    !valid.includes(PropertyStatus.AVAILABLE)
  ) {
    return PropertyStatus.MAINTENANCE;
  }
  if (valid.includes(PropertyStatus.AVAILABLE)) {
    return PropertyStatus.AVAILABLE;
  }
  if (valid.includes(PropertyStatus.OCCUPIED)) {
    // Mixed occupied + unavailable: tenants are in place and nothing is
    // rentable — the property reads as occupied, never as available.
    return PropertyStatus.OCCUPIED;
  }
  return fallback;
}

export interface PropertyUnitStatusSummary {
  total: number;
  available: number;
  occupied: number;
  maintenance: number;
  unavailable: number;
  status: PropertyStatus;
}

/**
 * Property availability is a roll-up of unit state, never an independent
 * operator override. Occupancy itself is owned by the lease lifecycle; this
 * helper only provides the portfolio-level summary used by the UI and reports.
 */
export function summarizePropertyUnitStatuses(
  statuses: Array<string | undefined>,
  fallback: PropertyStatus
): PropertyUnitStatusSummary {
  const valid = statuses.filter((status): status is PropertyStatus =>
    Object.values(PropertyStatus).includes(status as PropertyStatus)
  );

  return {
    total: valid.length,
    available: valid.filter((status) => status === PropertyStatus.AVAILABLE)
      .length,
    occupied: valid.filter((status) => status === PropertyStatus.OCCUPIED)
      .length,
    maintenance: valid.filter(
      (status) => status === PropertyStatus.MAINTENANCE
    ).length,
    unavailable: valid.filter(
      (status) => status === PropertyStatus.UNAVAILABLE
    ).length,
    status: calculatePropertyStatusFromUnits(valid, fallback),
  };
}
