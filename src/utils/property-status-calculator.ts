import { PropertyStatus } from "@/types";
import { calculatePropertyStatusFromUnits as sharedStatusFromUnits } from "@/lib/leases/lifecycle-algorithms";

export interface UnitStatusSummary {
  available: number;
  occupied: number;
  maintenance: number;
  unavailable: number;
  total: number;
}

/**
 * One-argument convenience wrapper around the shared status truth table in
 * lifecycle-algorithms — every rollup path must derive identical statuses.
 * (The previous inline copy here returned AVAILABLE for an
 * occupied+unavailable mix, disagreeing with the lease lifecycle DAL.)
 */
export function calculatePropertyStatusFromUnits(
  unitStatuses: PropertyStatus[]
): PropertyStatus {
  return sharedStatusFromUnits(
    unitStatuses ?? [],
    PropertyStatus.AVAILABLE
  );
}

/**
 * Get unit status summary for display purposes
 */
export function getUnitStatusSummary(
  unitStatuses: PropertyStatus[]
): UnitStatusSummary {
  if (!unitStatuses || unitStatuses.length === 0) {
    return {
      available: 0,
      occupied: 0,
      maintenance: 0,
      unavailable: 0,
      total: 0,
    };
  }

  return {
    available: unitStatuses.filter((s) => s === PropertyStatus.AVAILABLE)
      .length,
    occupied: unitStatuses.filter((s) => s === PropertyStatus.OCCUPIED).length,
    maintenance: unitStatuses.filter((s) => s === PropertyStatus.MAINTENANCE)
      .length,
    unavailable: unitStatuses.filter((s) => s === PropertyStatus.UNAVAILABLE)
      .length,
    total: unitStatuses.length,
  };
}

/**
 * Check if property status should be updated based on unit changes
 */
export function shouldUpdatePropertyStatus(
  currentPropertyStatus: PropertyStatus,
  unitStatuses: PropertyStatus[]
): boolean {
  const calculatedStatus = calculatePropertyStatusFromUnits(unitStatuses);
  return currentPropertyStatus !== calculatedStatus;
}

/**
 * Get occupancy rate as percentage
 */
export function getOccupancyRate(unitStatuses: PropertyStatus[]): number {
  if (!unitStatuses || unitStatuses.length === 0) {
    return 0;
  }

  const occupiedCount = unitStatuses.filter(
    (s) => s === PropertyStatus.OCCUPIED
  ).length;
  return Math.round((occupiedCount / unitStatuses.length) * 100);
}

/**
 * Get availability rate as percentage
 */
export function getAvailabilityRate(unitStatuses: PropertyStatus[]): number {
  if (!unitStatuses || unitStatuses.length === 0) {
    return 0;
  }

  const availableCount = unitStatuses.filter(
    (s) => s === PropertyStatus.AVAILABLE
  ).length;
  return Math.round((availableCount / unitStatuses.length) * 100);
}

