/**
 * Single source of truth for the tenant status machine.
 *
 * Two rules govern a manual status change:
 *  1. The transition must exist in TENANT_STATUS_TRANSITIONS (state machine).
 *  2. It must not conflict with lease-derived residency — `active` and
 *     `moved_out` are always owned by the lease, and `inactive`/`terminated`
 *     are blocked while a lease is still active (end the lease first).
 *
 * The UI and both API paths import from here so the options a user can pick
 * always match what the server will accept — no dropdown offers a transition
 * that is guaranteed to 409.
 */

export const TENANT_STATUS_TRANSITIONS: Record<string, string[]> = {
  application_submitted: ["under_review", "approved", "terminated"],
  under_review: ["approved", "terminated"],
  approved: ["active", "terminated"],
  active: ["inactive", "moved_out", "terminated"],
  inactive: ["active", "moved_out", "terminated"],
  moved_out: ["terminated"],
  // Not a terminal state: a terminated tenant can be brought back into the
  // pipeline (re-screened, re-approved, or parked as inactive) so staff can
  // re-lease to a past tenant. `active` still comes from activating a lease.
  terminated: ["under_review", "approved", "inactive"],
};

/** All transitions the state machine allows from `currentStatus`. */
export function getTenantStatusTransitions(currentStatus?: string): string[] {
  return currentStatus ? TENANT_STATUS_TRANSITIONS[currentStatus] ?? [] : [];
}

export function getLeaseDerivedStatusViolation(
  targetStatus: string,
  hasActiveLease: boolean
): string | null {
  if (targetStatus === "active") {
    return "Active residency is lease-derived; activate the lease instead";
  }
  if (targetStatus === "moved_out") {
    return "Move-out is lease-derived; terminate or expire the lease instead";
  }
  if (
    hasActiveLease &&
    ["inactive", "terminated"].includes(targetStatus)
  ) {
    return "End the active lease before changing the tenant's residency status";
  }
  return null;
}

/**
 * The transitions a user can actually pick right now: the state-machine
 * transitions minus the ones the lease-derived guard would reject. This is
 * what the UI should render, so every offered option succeeds.
 */
export function getSelectableTenantStatuses(
  currentStatus: string | undefined,
  hasActiveLease: boolean
): string[] {
  return getTenantStatusTransitions(currentStatus).filter(
    (status) => getLeaseDerivedStatusViolation(status, hasActiveLease) === null
  );
}

/**
 * Whether the lease-derived guard is currently hiding one or more transitions
 * that the state machine would otherwise allow — the signal to show the
 * "manage residency from the lease" hint in the UI.
 */
export function hasLeaseDerivedHiddenTransitions(
  currentStatus: string | undefined,
  hasActiveLease: boolean
): boolean {
  return (
    getTenantStatusTransitions(currentStatus).length >
    getSelectableTenantStatuses(currentStatus, hasActiveLease).length
  );
}
