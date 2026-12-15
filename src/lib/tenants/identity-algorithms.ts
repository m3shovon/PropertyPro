/**
 * Pure tenant identity/residency algorithms.
 *
 * User is the canonical identity and residency record. Tenant is an optional
 * profile extension. These helpers contain no Mongoose behavior so ownership
 * rules can be unit tested and reused by reconciliation tooling.
 */

export const TENANT_PROFILE_FIELDS = [
  "dateOfBirth",
  "ssn",
  "employmentInfo",
  "emergencyContacts",
  "documents",
  "stripeCustomerId",
  "creditScore",
] as const;

// backgroundCheckStatus lives on User: the approve/reject workflows write it
// there (User.changeStatus), so User must be the single writer. Auto-upserted
// Tenant profiles used to shadow it with their schema default ("pending"),
// making the merged view contradict the approval flow.
export const TENANT_USER_FIELDS = [
  "firstName",
  "lastName",
  "email",
  "phone",
  "avatar",
  "tenantStatus",
  "applicationDate",
  "screeningScore",
  "applicationNotes",
  "preferredContactMethod",
  "emergencyContactVerified",
  "backgroundCheckStatus",
] as const;

type PlainRecord = Record<string, any>;

function present(value: unknown): boolean {
  return value !== undefined && value !== null;
}

export function splitTenantUpdate(input: PlainRecord): {
  user: PlainRecord;
  profile: PlainRecord;
} {
  const user: PlainRecord = {};
  const profile: PlainRecord = {};

  for (const field of TENANT_USER_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      user[field] = input[field];
    }
  }
  for (const field of TENANT_PROFILE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(input, field)) {
      profile[field] = input[field];
    }
  }

  return { user, profile };
}

/**
 * Build the stable API shape. A profile can enrich the user, but it can never
 * replace the canonical User _id/userId or overwrite residency fields.
 */
export function mergeTenantIdentity(
  user: PlainRecord,
  profile?: PlainRecord | null,
  metadata: PlainRecord = {}
): PlainRecord {
  const result: PlainRecord = { ...user };

  for (const field of TENANT_PROFILE_FIELDS) {
    if (present(profile?.[field])) {
      result[field] = profile![field];
    }
  }

  // Backward-compatible residency read: User wins; old Tenant-only values are
  // used only while existing data is waiting for reconciliation.
  for (const field of ["moveInDate", "moveOutDate"] as const) {
    if (!present(result[field]) && present(profile?.[field])) {
      result[field] = profile![field];
    }
  }
  if (!present(result.applicationDate) && present(profile?.applicationDate)) {
    result.applicationDate = profile!.applicationDate;
  }
  // Legacy fallback: profiles written before backgroundCheckStatus moved to
  // User may hold the only value.
  if (
    !present(result.backgroundCheckStatus) &&
    present(profile?.backgroundCheckStatus)
  ) {
    result.backgroundCheckStatus = profile!.backgroundCheckStatus;
  }

  Object.assign(result, metadata);
  const canonicalId = user._id ?? user.id;
  result._id = canonicalId;
  result.id = String(canonicalId);
  result.userId = canonicalId;
  result.tenantProfileId = profile?._id ?? null;
  delete result.ssn;

  return result;
}

export interface ResidencyLeaseInput {
  _id: unknown;
  status: string;
  startDate?: Date | string | null;
  endDate?: Date | string | null;
  terminatedDate?: Date | string | null;
}

export interface DerivedTenantResidency {
  currentLeaseId: unknown | null;
  tenantStatus: "active" | "moved_out" | "terminated" | null;
  moveInDate: Date | null;
  moveOutDate: Date | null;
  leaseHistory: Array<{
    leaseId: unknown;
    startDate: Date;
    endDate?: Date;
    status: "active" | "completed" | "terminated";
  }>;
}

function asDate(value?: Date | string | null): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function descendingStart(left: ResidencyLeaseInput, right: ResidencyLeaseInput) {
  return (
    (asDate(right.startDate)?.getTime() ?? 0) -
    (asDate(left.startDate)?.getTime() ?? 0)
  );
}

/** Derive the singular compatibility residency fields from lease reality. */
export function deriveTenantResidency(
  leases: ResidencyLeaseInput[]
): DerivedTenantResidency {
  const relevant = leases
    .filter((lease) =>
      ["active", "expired", "terminated", "renewed"].includes(lease.status)
    )
    .sort(descendingStart);
  const active = relevant.filter((lease) => lease.status === "active");
  const primary = active[0] ?? null;
  const latestEnded = relevant
    .filter((lease) => lease.status !== "active")
    .sort((left, right) => {
      const leftEnd = asDate(left.terminatedDate ?? left.endDate)?.getTime() ?? 0;
      const rightEnd = asDate(right.terminatedDate ?? right.endDate)?.getTime() ?? 0;
      return rightEnd - leftEnd;
    })[0];

  const leaseHistory = relevant.map((lease) => {
    const startDate = asDate(lease.startDate) ?? new Date(0);
    if (lease.status === "active") {
      return { leaseId: lease._id, startDate, status: "active" as const };
    }
    const endDate = asDate(lease.terminatedDate ?? lease.endDate) ?? undefined;
    return {
      leaseId: lease._id,
      startDate,
      ...(endDate ? { endDate } : {}),
      status:
        lease.status === "terminated"
          ? ("terminated" as const)
          : ("completed" as const),
    };
  });

  if (primary) {
    return {
      currentLeaseId: primary._id,
      tenantStatus: "active",
      moveInDate: asDate(primary.startDate),
      moveOutDate: null,
      leaseHistory,
    };
  }

  if (latestEnded) {
    return {
      currentLeaseId: null,
      tenantStatus:
        latestEnded.status === "terminated" ? "terminated" : "moved_out",
      moveInDate: asDate(latestEnded.startDate),
      moveOutDate: asDate(
        latestEnded.terminatedDate ?? latestEnded.endDate
      ),
      leaseHistory,
    };
  }

  return {
    currentLeaseId: null,
    tenantStatus: null,
    moveInDate: null,
    moveOutDate: null,
    leaseHistory: [],
  };
}
