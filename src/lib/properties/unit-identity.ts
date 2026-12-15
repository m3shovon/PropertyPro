import { PropertyStatus } from "@/types";
import { normalizeUnitInput } from "@/lib/properties/unit-input";

type UnitLike = Record<string, any>;

export interface PropertyUnitIdentityMapResult {
  mappedUnits: UnitLike[];
  preservedIds: Set<string>;
}

interface UnitIdentityClaims {
  claimedByIndex: Map<number, UnitLike>;
  preservedIds: Set<string>;
}

/**
 * Match incoming unit rows to existing embedded units without allowing an
 * earlier number-only row to steal the id explicitly claimed by a later row
 * in the same payload. Shared by the pre-validation detail merge and the
 * post-validation identity mapping so both resolve the exact same pairs.
 */
function claimExistingUnits(
  incomingUnits: UnitLike[],
  existingUnits: UnitLike[]
): UnitIdentityClaims {
  const existingById = new Map<string, UnitLike>(
    existingUnits.map((unit) => [String(unit._id), unit])
  );
  const existingByUnitNumber = new Map<string, UnitLike>();
  for (const unit of existingUnits) {
    if (unit?.unitNumber == null) continue;
    const key = String(unit.unitNumber);
    if (!existingByUnitNumber.has(key)) {
      existingByUnitNumber.set(key, unit);
    }
  }

  const claimedByIndex = new Map<number, UnitLike>();
  const preservedIds = new Set<string>();

  // Pass 1: reserve every valid explicit id claim across the entire payload.
  // Incoming order must not let a number-only row consume one of these ids.
  incomingUnits.forEach((incoming, index) => {
    const incomingId = incoming?._id;
    if (!incomingId) return;
    const existing = existingById.get(String(incomingId));
    const existingId = existing?._id ? String(existing._id) : null;
    if (!existing || !existingId || preservedIds.has(existingId)) return;
    claimedByIndex.set(index, existing);
    preservedIds.add(existingId);
  });

  // Pass 2: number matching is only a compatibility fallback for rows that did
  // not explicitly claim an id, and can only use ids left over from pass 1.
  incomingUnits.forEach((incoming, index) => {
    if (claimedByIndex.has(index) || incoming?.unitNumber == null) return;
    const existing = existingByUnitNumber.get(String(incoming.unitNumber));
    const existingId = existing?._id ? String(existing._id) : null;
    if (!existing || !existingId || preservedIds.has(existingId)) return;
    claimedByIndex.set(index, existing);
    preservedIds.add(existingId);
  });

  return { claimedByIndex, preservedIds };
}

function toPlainUnit(unit: UnitLike): UnitLike {
  return typeof (unit as any)?.toObject === "function"
    ? (unit as any).toObject()
    : unit;
}

/**
 * Merge (possibly partial) incoming unit payloads over their matched existing
 * units BEFORE schema validation. The property edit form submits only the
 * summary fields (number/type/beds/baths/sqft/rent/deposit/status/images);
 * without this merge, validation re-defaults every omitted detail field
 * (features, appliances, parking, utilities, notes, attachments, dates) and
 * silently resets them on every property save. Matched units keep their `_id`
 * so mapPropertyUnitsPreservingIdentity re-claims the exact same pairs after
 * validation; lease-owned occupancy fields are stripped here and restored from
 * the existing unit in that mapping step.
 */
export function mergePropertyUnitsWithExisting(
  incomingUnits: UnitLike[],
  existingUnits: UnitLike[]
): UnitLike[] {
  const { claimedByIndex } = claimExistingUnits(incomingUnits, existingUnits);

  return incomingUnits.map((incoming, index) => {
    const existing = claimedByIndex.get(index);
    if (!existing) {
      return normalizeUnitInput(incoming);
    }
    const existingPlain = toPlainUnit(existing);
    return {
      ...normalizeUnitInput(incoming, existingPlain),
      _id: String(existingPlain._id ?? existing._id),
    };
  });
}

/**
 * Preserve embedded-unit identity without allowing an earlier number-only row
 * to steal the id explicitly claimed by a later row in the same payload.
 */
export function mapPropertyUnitsPreservingIdentity(
  incomingUnits: UnitLike[],
  existingUnits: UnitLike[]
): PropertyUnitIdentityMapResult {
  const { claimedByIndex, preservedIds } = claimExistingUnits(
    incomingUnits,
    existingUnits
  );

  const mappedUnits = incomingUnits.map((incoming, index) => {
    const { _id: _incomingId, ...unitData } = incoming ?? {};
    const existing = claimedByIndex.get(index);
    if (!existing) {
      return {
        ...unitData,
        status:
          unitData.status === PropertyStatus.OCCUPIED
            ? PropertyStatus.AVAILABLE
            : unitData.status,
      };
    }

    // Occupancy belongs to the lease lifecycle. Property edits may change unit
    // metadata, but cannot forge or clear occupied state and back-references.
    const occupancySafeStatus =
      existing.status === PropertyStatus.OCCUPIED
        ? PropertyStatus.OCCUPIED
        : unitData.status === PropertyStatus.OCCUPIED
          ? existing.status
          : unitData.status;

    return {
      ...unitData,
      _id: existing._id,
      status: occupancySafeStatus,
      currentTenantId: existing.currentTenantId,
      currentLeaseId: existing.currentLeaseId,
    };
  });

  return { mappedUnits, preservedIds };
}
