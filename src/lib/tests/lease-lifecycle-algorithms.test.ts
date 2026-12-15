import assert from "node:assert/strict";
import test from "node:test";
import { InvoiceStatus, LeaseStatus, PropertyStatus } from "@/types";
import { buildEffectiveOverdueInvoiceFilter } from "@/lib/invoice/invoice-shared";
import {
  ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES,
  calculatePropertyStatusFromUnits,
  getAllowedLeaseStatusTransitions,
  areLeaseIdentityFieldsFrozen,
  getChangedBillingCriticalLeaseFields,
  getChangedLeaseIdentityFields,
  getEndedLeaseCutoff,
  getTerminationDateError,
  hasGeneratedInvoiceSchedule,
  isFutureCalendarDate,
  isPastCalendarDate,
  isLeaseSignableStatus,
  isLeaseStatusTransitionAllowed,
  isLeaseDeletableStatus,
  isLeaseEditableStatus,
  isLeaseTerminableStatus,
  LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES,
  LEASE_BILLING_LOCK_INVOICE_STATUSES,
  leasePeriodsOverlap,
  shouldSynchronizeLeaseOccupancy,
  summarizePropertyUnitStatuses,
} from "@/lib/leases/lifecycle-algorithms";

test("lease overlap treats start and end dates as inclusive", () => {
  const existingStart = new Date(2026, 0, 1);
  const existingEnd = new Date(2026, 0, 31);

  assert.equal(
    leasePeriodsOverlap(
      existingStart,
      existingEnd,
      new Date(2026, 0, 31),
      new Date(2026, 1, 28)
    ),
    true
  );
  assert.equal(
    leasePeriodsOverlap(
      existingStart,
      existingEnd,
      new Date(2026, 1, 1),
      new Date(2026, 1, 28)
    ),
    false
  );
});

test("ended leases cannot be reactivated through a direct status change", () => {
  assert.equal(
    isLeaseStatusTransitionAllowed(LeaseStatus.DRAFT, LeaseStatus.ACTIVE),
    true
  );
  assert.equal(
    isLeaseStatusTransitionAllowed(LeaseStatus.ACTIVE, LeaseStatus.PENDING),
    false
  );
  assert.equal(
    isLeaseStatusTransitionAllowed(LeaseStatus.TERMINATED, LeaseStatus.ACTIVE),
    false
  );
});

test("status UI and signing APIs can share the canonical transition policy", () => {
  assert.deepEqual(getAllowedLeaseStatusTransitions(LeaseStatus.DRAFT), [
    LeaseStatus.PENDING,
    LeaseStatus.PENDING_SIGNATURE,
    LeaseStatus.ACTIVE,
  ]);
  // Termination is the one management action left for an expired lease.
  assert.deepEqual(getAllowedLeaseStatusTransitions(LeaseStatus.EXPIRED), [
    LeaseStatus.TERMINATED,
  ]);

  assert.equal(isLeaseSignableStatus(LeaseStatus.DRAFT), true);
  assert.equal(isLeaseSignableStatus(LeaseStatus.PENDING_SIGNATURE), true);
  assert.equal(isLeaseSignableStatus(LeaseStatus.PENDING), false);
  assert.equal(isLeaseSignableStatus(LeaseStatus.ACTIVE), false);
});

test("a manager can end any lease that has not already ended", () => {
  assert.equal(isLeaseTerminableStatus(LeaseStatus.ACTIVE), true);
  assert.equal(isLeaseTerminableStatus(LeaseStatus.EXPIRED), true);
  assert.equal(isLeaseTerminableStatus(LeaseStatus.PENDING), true);
  assert.equal(isLeaseTerminableStatus(LeaseStatus.PENDING_SIGNATURE), true);

  // Already ended (retry path handles TERMINATED), superseded, or never live.
  assert.equal(isLeaseTerminableStatus(LeaseStatus.TERMINATED), false);
  assert.equal(isLeaseTerminableStatus(LeaseStatus.RENEWED), false);
  assert.equal(isLeaseTerminableStatus(LeaseStatus.DRAFT), false);

  // The transition map must agree, or the model's pre-save hook would refuse
  // what the termination workflow just allowed.
  assert.equal(
    isLeaseStatusTransitionAllowed(LeaseStatus.EXPIRED, LeaseStatus.TERMINATED),
    true
  );
  assert.equal(
    isLeaseStatusTransitionAllowed(LeaseStatus.PENDING, LeaseStatus.TERMINATED),
    true
  );
  assert.equal(
    isLeaseStatusTransitionAllowed(
      LeaseStatus.PENDING_SIGNATURE,
      LeaseStatus.TERMINATED
    ),
    true
  );
});

test("ended leases cancel the unpaid remainder of future partial invoices", () => {
  const cancellableStatuses: readonly InvoiceStatus[] =
    ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES;
  assert.equal(
    cancellableStatuses.includes(InvoiceStatus.PARTIAL),
    true
  );
  assert.equal(cancellableStatuses.includes(InvoiceStatus.PAID), false);
  assert.equal(cancellableStatuses.includes(InvoiceStatus.CANCELLED), false);
});

test("canonical invoices lock only effective billing-critical lease edits", () => {
  assert.equal(
    LEASE_BILLING_LOCK_INVOICE_STATUSES.includes(InvoiceStatus.PARTIAL),
    true
  );
  assert.equal(
    LEASE_BILLING_LOCK_INVOICE_STATUSES.includes(InvoiceStatus.PAID),
    true
  );

  const currentLease = {
    propertyId: "property-1",
    unitId: "unit-1",
    tenantId: "tenant-1",
    startDate: new Date("2026-01-01T00:00:00.000Z"),
    endDate: new Date("2026-12-31T00:00:00.000Z"),
    terms: {
      rentAmount: 2_000,
      securityDeposit: 2_000,
      paymentConfig: { rentDueDay: 1 },
    },
  };

  assert.deepEqual(
    getChangedBillingCriticalLeaseFields(currentLease, {
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      terms: { rentAmount: 2_000 },
      notes: "non-billing edit",
    }),
    []
  );
  assert.deepEqual(
    getChangedBillingCriticalLeaseFields(currentLease, {
      tenantId: "tenant-2",
      terms: { paymentConfig: { rentDueDay: 5 } },
      notes: "also changed",
    }),
    ["tenantId", "terms"]
  );
});

test("termination scheduling compares calendar days, not time of day", () => {
  const now = new Date(2026, 6, 10, 18, 30);

  assert.equal(isFutureCalendarDate(new Date(2026, 6, 10, 23, 59), now), false);
  assert.equal(isFutureCalendarDate(new Date(2026, 6, 11, 0, 0), now), true);
  assert.equal(isPastCalendarDate(new Date(2026, 6, 9, 23, 59), now), true);
  assert.equal(isPastCalendarDate(new Date(2026, 6, 10, 0, 0), now), false);
});

test("any real calendar date is a valid termination date", () => {
  // Backdated move-outs, overrun leases ended after their printed end date,
  // and scheduled future ends are all management decisions — only a value
  // that is not a date at all is rejected.
  assert.equal(getTerminationDateError(new Date(2025, 11, 31)), null);
  assert.equal(getTerminationDateError(new Date(2027, 0, 1)), null);
  assert.equal(getTerminationDateError(new Date(2026, 6, 15)), null);
  assert.equal(
    getTerminationDateError(new Date("not-a-date")),
    "Invalid termination date"
  );
});

test("expired leases always cut off at end date, not a stale termination date", () => {
  const endDate = new Date(2026, 5, 30);
  const staleTermination = new Date(2026, 7, 15);

  assert.equal(
    getEndedLeaseCutoff(
      LeaseStatus.EXPIRED,
      staleTermination,
      endDate
    ).getTime(),
    endDate.getTime()
  );
  assert.equal(
    getEndedLeaseCutoff(
      LeaseStatus.TERMINATED,
      staleTermination,
      endDate
    ).getTime(),
    staleTermination.getTime()
  );
});

test("property status remains available while any unit is available", () => {
  assert.equal(
    calculatePropertyStatusFromUnits(
      [PropertyStatus.OCCUPIED, PropertyStatus.AVAILABLE],
      PropertyStatus.OCCUPIED
    ),
    PropertyStatus.AVAILABLE
  );
  assert.equal(
    calculatePropertyStatusFromUnits(
      [PropertyStatus.OCCUPIED, PropertyStatus.OCCUPIED],
      PropertyStatus.AVAILABLE
    ),
    PropertyStatus.OCCUPIED
  );
});

test("property status summary is derived from unit lifecycle state", () => {
  assert.deepEqual(
    summarizePropertyUnitStatuses(
      [
        PropertyStatus.OCCUPIED,
        PropertyStatus.OCCUPIED,
        PropertyStatus.MAINTENANCE,
        PropertyStatus.UNAVAILABLE,
      ],
      PropertyStatus.AVAILABLE
    ),
    {
      total: 4,
      available: 0,
      occupied: 2,
      maintenance: 1,
      unavailable: 1,
      status: PropertyStatus.MAINTENANCE,
    }
  );

  assert.equal(
    summarizePropertyUnitStatuses(
      [PropertyStatus.OCCUPIED, PropertyStatus.AVAILABLE],
      PropertyStatus.OCCUPIED
    ).status,
    PropertyStatus.AVAILABLE
  );
});

test("occupancy synchronization runs only for occupancy-relevant lease saves", () => {
  assert.equal(
    shouldSynchronizeLeaseOccupancy(LeaseStatus.ACTIVE, true),
    true
  );
  assert.equal(
    shouldSynchronizeLeaseOccupancy(LeaseStatus.TERMINATED, true),
    true
  );
  assert.equal(
    shouldSynchronizeLeaseOccupancy(LeaseStatus.DRAFT, true),
    false
  );
  assert.equal(
    shouldSynchronizeLeaseOccupancy(LeaseStatus.TERMINATED, false),
    false
  );
});

test("every lease stays editable except one superseded by its renewal", () => {
  assert.equal(isLeaseEditableStatus(LeaseStatus.DRAFT), true);
  assert.equal(isLeaseEditableStatus(LeaseStatus.PENDING), true);
  assert.equal(isLeaseEditableStatus(LeaseStatus.PENDING_SIGNATURE), true);
  assert.equal(isLeaseEditableStatus(LeaseStatus.ACTIVE), true);
  // Ended leases are records, and records sometimes need correcting. The PUT
  // route still refuses identity re-pointing and billed-invoice rewrites.
  assert.equal(isLeaseEditableStatus(LeaseStatus.TERMINATED), true);
  assert.equal(isLeaseEditableStatus(LeaseStatus.EXPIRED), true);
  // A renewed lease was replaced by its successor; editing it would fork the
  // renewal chain.
  assert.equal(isLeaseEditableStatus(LeaseStatus.RENEWED), false);
});

test("only a lease that holds no unit reservation can be deleted", () => {
  assert.equal(isLeaseDeletableStatus(LeaseStatus.DRAFT), true);
  assert.equal(isLeaseDeletableStatus(LeaseStatus.TERMINATED), true);
  assert.equal(isLeaseDeletableStatus(LeaseStatus.EXPIRED), true);

  // These reserve the unit — deleting one would leave it occupied by a lease
  // that no query can see.
  assert.equal(isLeaseDeletableStatus(LeaseStatus.ACTIVE), false);
  assert.equal(isLeaseDeletableStatus(LeaseStatus.PENDING), false);
  assert.equal(isLeaseDeletableStatus(LeaseStatus.PENDING_SIGNATURE), false);
});

test("a scheduled-only forecast does not freeze a lease, but a billed charge does", () => {
  const hardLock: readonly InvoiceStatus[] =
    LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES;

  // Nothing has been presented to the tenant yet: the schedule is rebuildable,
  // so an unpaid active lease stays editable.
  assert.equal(hardLock.includes(InvoiceStatus.SCHEDULED), false);
  assert.equal(hardLock.includes(InvoiceStatus.CANCELLED), false);

  // These have been sent, are owed, or carry money — the lease behind them
  // must stop moving.
  assert.equal(hardLock.includes(InvoiceStatus.ISSUED), true);
  assert.equal(hardLock.includes(InvoiceStatus.OVERDUE), true);
  assert.equal(hardLock.includes(InvoiceStatus.PARTIAL), true);
  assert.equal(hardLock.includes(InvoiceStatus.PAID), true);

  // The hard lock must stay a strict subset of the canonical set, otherwise
  // the two guards would disagree about what a canonical invoice is.
  for (const status of hardLock) {
    assert.equal(
      (LEASE_BILLING_LOCK_INVOICE_STATUSES as readonly InvoiceStatus[]).includes(
        status
      ),
      true
    );
  }
});

test("identity fields freeze once a lease has claimed or reserved a unit", () => {
  assert.equal(areLeaseIdentityFieldsFrozen(LeaseStatus.ACTIVE), true);
  assert.equal(areLeaseIdentityFieldsFrozen(LeaseStatus.TERMINATED), true);
  assert.equal(areLeaseIdentityFieldsFrozen(LeaseStatus.EXPIRED), true);
  // A lease activated ahead of its start date parks at PENDING holding a
  // generated invoice schedule and (with a deposit) a SecurityDeposit tracker,
  // both of which denormalize tenant/property/unit. Re-pointing it left those
  // naming the wrong tenant with nothing downstream to repair them.
  assert.equal(areLeaseIdentityFieldsFrozen(LeaseStatus.PENDING), true);
  // Still genuinely unclaimed: no unit, no schedule, nothing to contradict.
  assert.equal(areLeaseIdentityFieldsFrozen(LeaseStatus.DRAFT), false);
  assert.equal(
    areLeaseIdentityFieldsFrozen(LeaseStatus.PENDING_SIGNATURE),
    false
  );
});

test("a lease carries a generated schedule from activation, including a scheduled one", () => {
  // The pair that already own invoices — an edit to either has to rebuild.
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.ACTIVE), true);
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.PENDING), true);

  // Generation happens at activation, which is what produces the two above.
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.DRAFT), false);
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.PENDING_SIGNATURE), false);

  // Ended leases had their unbilled charges voided at lease end; rebuilding
  // one would resurrect exactly the charges termination cancelled.
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.TERMINATED), false);
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.EXPIRED), false);
  assert.equal(hasGeneratedInvoiceSchedule(LeaseStatus.RENEWED), false);

  // Every schedule-bearing status must also be identity-frozen: rebuilding
  // replaces invoices, but nothing re-points a deposit tracker, so a status
  // that can be re-pointed while holding a schedule is the exact bug this
  // pairing closes.
  for (const status of [LeaseStatus.ACTIVE, LeaseStatus.PENDING] as const) {
    assert.ok(
      areLeaseIdentityFieldsFrozen(status),
      `${status} owns an invoice schedule but its identity is not frozen`
    );
  }
});

test("an edit form echoing unchanged ids back is not treated as moving the lease", () => {
  const currentLease = {
    propertyId: "property-1",
    unitId: "unit-1",
    tenantId: "tenant-1",
  };

  // The edit form always ships all three; unchanged values must not trip the
  // identity guard, or an active lease could never be edited at all.
  assert.deepEqual(
    getChangedLeaseIdentityFields(currentLease, {
      propertyId: "property-1",
      unitId: "unit-1",
      tenantId: "tenant-1",
      terms: { rentAmount: 2000 },
    }),
    []
  );

  assert.deepEqual(
    getChangedLeaseIdentityFields(currentLease, {
      propertyId: "property-1",
      unitId: "unit-2",
      tenantId: "tenant-1",
    }),
    ["unitId"]
  );
});

test("ending a lease preserves cash already received on cancelled charges", () => {
  // Ending a lease rewrites a PARTIAL invoice to CANCELLED and deliberately
  // preserves amountPaid (Lease.handleLeaseStatusSideEffects: "For PARTIAL
  // invoices this preserves amountPaid, paymentIds, and payment history").
  // Deleting the lease afterwards soft-deletes those rows with provenance
  // stamps rather than blocking — the deletion guard now stops only payments
  // still mid-flight at a gateway.
  const cancellableWhileEnding: readonly InvoiceStatus[] =
    ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES;
  assert.equal(cancellableWhileEnding.includes(InvoiceStatus.PARTIAL), true);

  const hardLock: readonly InvoiceStatus[] =
    LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES;
  assert.equal(hardLock.includes(InvoiceStatus.CANCELLED), false);

  // Read paths never trust the stored status label: AR reports derive OVERDUE
  // from dates and balance, so they keep working on swept-lease-free data.
  const now = new Date("2026-07-26T00:00:00.000Z");
  const readPathFilter = buildEffectiveOverdueInvoiceFilter(now);
  assert.deepEqual(readPathFilter.status, { $ne: InvoiceStatus.CANCELLED });
  assert.deepEqual(readPathFilter.balanceRemaining, { $gt: 0 });
});
