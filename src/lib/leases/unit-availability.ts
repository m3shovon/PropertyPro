import type { ClientSession } from "mongoose";
import { Lease } from "@/models";
import { LeaseStatus } from "@/types";
import { UNIT_RESERVING_LEASE_STATUSES } from "@/lib/leases/lifecycle-algorithms";

export function unitReservationKey(propertyId: unknown, unitId: unknown): string {
  return `${String(propertyId)}:${String(unitId)}`;
}

/**
 * The reserving statuses that leave the unit's own status alone.
 *
 * Activation flips the unit to OCCUPIED, so an ACTIVE lease is already visible
 * in the unit itself. PENDING and PENDING_SIGNATURE are the ones that are not:
 * `evaluateUnitOccupancyPolicy` requires such a unit to *stay* AVAILABLE until
 * the lease activates or is cancelled, which is exactly why every reader of
 * "what can actually be rented" has to subtract them by hand.
 */
export const PENDING_RESERVATION_LEASE_STATUSES = [
  LeaseStatus.PENDING,
  LeaseStatus.PENDING_SIGNATURE,
] as const;

/**
 * Unit ids that are spoken for by a lease out for signature.
 *
 * Portfolio-wide when called with no argument — the set is small by nature
 * (deals in flight, not tenancies), which is what lets the public listings
 * query subtract it inline instead of joining the Lease collection per row.
 */
export async function getPendingReservedUnitIds(
  propertyIds?: unknown[]
): Promise<unknown[]> {
  if (propertyIds && propertyIds.length === 0) return [];

  const query: Record<string, unknown> = {
    status: { $in: [...PENDING_RESERVATION_LEASE_STATUSES] },
    deletedAt: null,
  };
  if (propertyIds) query.propertyId = { $in: propertyIds };

  const leases = await Lease.find(query).select("unitId").lean();
  return leases
    .map((lease) => lease.unitId)
    .filter((unitId): unitId is NonNullable<typeof unitId> => Boolean(unitId));
}

export interface UnitReservationPeriod {
  startDate: Date;
  endDate: Date;
  status: string;
}

export async function getUnitReservationPeriods(
  propertyIds: unknown[]
): Promise<Map<string, UnitReservationPeriod[]>> {
  const result = new Map<string, UnitReservationPeriod[]>();
  if (propertyIds.length === 0) return result;
  const leases = await Lease.find({
    propertyId: { $in: propertyIds },
    status: { $in: UNIT_RESERVING_LEASE_STATUSES },
    deletedAt: null,
  })
    .select("propertyId unitId startDate endDate status")
    .lean();
  for (const lease of leases) {
    const key = unitReservationKey(lease.propertyId, lease.unitId);
    const periods = result.get(key) ?? [];
    periods.push({
      startDate: lease.startDate,
      endDate: lease.endDate,
      status: lease.status,
    });
    result.set(key, periods);
  }
  return result;
}

/**
 * The statuses that stake a claim on a unit's dates.
 *
 * Wider than `UNIT_RESERVING_LEASE_STATUSES` by exactly one entry: DRAFT. A
 * draft deliberately does *not* reserve the unit — the home stays listed and
 * keeps taking applications, because a draft is a work in progress rather than
 * an offer. But two leases covering one unit over the same dates can never both
 * complete, so anything that *creates* a lease subtracts drafts even though
 * everything that *displays* availability does not. Without this, approving two
 * applicants for one home produced two drafts in silence and the clash only
 * surfaced when the second was sent for signature.
 */
export const UNIT_CLAIMING_LEASE_STATUSES = [
  ...UNIT_RESERVING_LEASE_STATUSES,
  LeaseStatus.DRAFT,
] as const;

export interface UnitClaim {
  propertyId: unknown;
  unitId: unknown;
  startDate: Date;
  endDate: Date;
}

export interface ClashingLease {
  _id: unknown;
  leaseNumber?: string | null;
  status: LeaseStatus;
  startDate: Date;
  endDate: Date;
}

/**
 * The lease already covering this unit over these dates, if there is one.
 *
 * Soft-deleted leases are excluded — they hold nothing, and the hand-rolled
 * versions of this query that predated it did not say so, so a deleted lease
 * could block a unit forever.
 */
export async function findClashingUnitLease(
  claim: UnitClaim,
  options: { session?: ClientSession | null; excludeLeaseId?: unknown } = {}
): Promise<ClashingLease | null> {
  const query: Record<string, unknown> = {
    propertyId: claim.propertyId,
    unitId: claim.unitId,
    status: { $in: [...UNIT_CLAIMING_LEASE_STATUSES] },
    deletedAt: null,
    startDate: { $lte: claim.endDate },
    endDate: { $gte: claim.startDate },
  };
  if (options.excludeLeaseId) {
    query._id = { $ne: options.excludeLeaseId };
  }

  return Lease.findOne(query)
    .select("_id leaseNumber status startDate endDate")
    .session(options.session ?? null)
    .lean<ClashingLease>();
}

/**
 * How to name a clashing lease to someone who has to go and deal with it.
 * A draft reads very differently from a signed tenancy, and the number is what
 * they will search for.
 */
export function describeClashingLease(lease: ClashingLease): string {
  const kind =
    lease.status === LeaseStatus.DRAFT
      ? "A draft lease"
      : lease.status === LeaseStatus.ACTIVE
        ? "An active lease"
        : "A lease awaiting signature";
  return lease.leaseNumber ? `${kind} (${lease.leaseNumber})` : kind;
}

export async function getReservedUnitKeys(
  propertyIds: unknown[],
  period?: { startDate: Date; endDate: Date }
): Promise<Set<string>> {
  if (propertyIds.length === 0) return new Set();
  const query: Record<string, unknown> = {
    propertyId: { $in: propertyIds },
    status: { $in: UNIT_RESERVING_LEASE_STATUSES },
    deletedAt: null,
  };
  if (period) {
    query.startDate = { $lte: period.endDate };
    query.endDate = { $gte: period.startDate };
  }
  const leases = await Lease.find(query)
    .select("propertyId unitId")
    .lean();
  return new Set(
    leases.map((lease) => unitReservationKey(lease.propertyId, lease.unitId))
  );
}
