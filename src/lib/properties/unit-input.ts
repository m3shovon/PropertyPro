import { LeaseStatus, PropertyStatus } from "@/types";

type UnitInput = Record<string, any>;

export type UnitOccupancyPolicyViolation =
  | "active_requires_occupied"
  | "reservation_requires_available"
  | "occupied_requires_active";

export const MANUALLY_ASSIGNABLE_UNIT_STATUSES = [
  PropertyStatus.AVAILABLE,
  PropertyStatus.MAINTENANCE,
  PropertyStatus.UNAVAILABLE,
] as const;

export function isUnitStatusManuallyAssignable(
  status: PropertyStatus
): boolean {
  return MANUALLY_ASSIGNABLE_UNIT_STATUSES.includes(
    status as (typeof MANUALLY_ASSIGNABLE_UNIT_STATUSES)[number]
  );
}

function hasOwn(value: UnitInput, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function optionalDate(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return undefined;
  return value instanceof Date ? value : new Date(String(value));
}

/**
 * Normalize current and legacy unit form shapes while stripping every
 * lease-owned identity/occupancy field before Zod validation.
 */
export function normalizeUnitInput(
  raw: unknown,
  existing: UnitInput = {}
): UnitInput {
  const body = raw && typeof raw === "object" ? (raw as UnitInput) : {};
  const {
    _id: _incomingId,
    currentTenantId: _incomingTenantId,
    currentLeaseId: _incomingLeaseId,
    ...safeBody
  } = body;
  const {
    _id: _existingId,
    currentTenantId: _existingTenantId,
    currentLeaseId: _existingLeaseId,
    ...safeExisting
  } = existing;

  const candidate: UnitInput = { ...safeExisting, ...safeBody };

  if (body.parking && typeof body.parking === "object") {
    candidate.parking = { ...(safeExisting.parking ?? {}), ...body.parking };
  } else {
    candidate.parking = {
      ...(safeExisting.parking ?? {}),
      ...(hasOwn(body, "parkingIncluded")
        ? { included: Boolean(body.parkingIncluded) }
        : {}),
      ...(hasOwn(body, "parkingSpaces") ? { spaces: body.parkingSpaces } : {}),
      ...(hasOwn(body, "parkingType") ? { type: body.parkingType } : {}),
      ...(hasOwn(body, "parkingGated")
        ? { gated: Boolean(body.parkingGated) }
        : {}),
      ...(hasOwn(body, "parkingAssigned")
        ? { assigned: Boolean(body.parkingAssigned) }
        : {}),
    };
  }

  if (body.utilities && typeof body.utilities === "object") {
    candidate.utilities = {
      ...(safeExisting.utilities ?? {}),
      ...body.utilities,
    };
  } else {
    const utilityFlags = [
      ["electricityIncluded", "electricity"],
      ["waterIncluded", "water"],
      ["gasIncluded", "gas"],
      ["internetIncluded", "internet"],
      ["heatingIncluded", "heating"],
      ["coolingIncluded", "cooling"],
      ["cableIncluded", "cable"],
      ["trashIncluded", "trash"],
      ["sewerIncluded", "sewer"],
    ] as const;
    candidate.utilities = { ...(safeExisting.utilities ?? {}) };
    for (const [flag, field] of utilityFlags) {
      if (hasOwn(body, flag)) {
        candidate.utilities[field] = body[flag] ? "included" : "tenant";
      }
    }
  }

  if (body.appliances && typeof body.appliances === "object") {
    candidate.appliances = {
      ...(safeExisting.appliances ?? {}),
      ...body.appliances,
    };
  } else {
    const applianceFields = [
      "refrigerator",
      "stove",
      "oven",
      "microwave",
      "dishwasher",
      "washer",
      "dryer",
      "washerDryerHookups",
    ] as const;
    candidate.appliances = { ...(safeExisting.appliances ?? {}) };
    for (const field of applianceFields) {
      if (hasOwn(body, field)) {
        candidate.appliances[field] = Boolean(body[field]);
      }
    }
  }

  if (hasOwn(body, "availableFrom")) {
    candidate.availableFrom = optionalDate(body.availableFrom);
  }
  if (hasOwn(body, "lastRenovated")) {
    candidate.lastRenovated = optionalDate(body.lastRenovated);
  }

  return candidate;
}

export function evaluateUnitOccupancyPolicy(
  requestedStatus: PropertyStatus,
  leaseStatuses: LeaseStatus[]
): UnitOccupancyPolicyViolation | null {
  if (leaseStatuses.includes(LeaseStatus.ACTIVE)) {
    return requestedStatus === PropertyStatus.OCCUPIED
      ? null
      : "active_requires_occupied";
  }
  if (
    leaseStatuses.some((status) =>
      [LeaseStatus.PENDING, LeaseStatus.PENDING_SIGNATURE].includes(status)
    )
  ) {
    return requestedStatus === PropertyStatus.AVAILABLE
      ? null
      : "reservation_requires_available";
  }
  return requestedStatus === PropertyStatus.OCCUPIED
    ? "occupied_requires_active"
    : null;
}
