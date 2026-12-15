import assert from "node:assert/strict";
import test from "node:test";
import { Property } from "@/models";
import { LeaseStatus, PropertyStatus } from "@/types";
import { unitSchema } from "@/lib/validations";
import {
  evaluateUnitOccupancyPolicy,
  isUnitStatusManuallyAssignable,
  MANUALLY_ASSIGNABLE_UNIT_STATUSES,
  normalizeUnitInput,
} from "@/lib/properties/unit-input";

test("unit input strips identity and occupancy fields before validation", () => {
  const normalized = normalizeUnitInput({
    _id: "507f1f77bcf86cd799439011",
    currentTenantId: "507f1f77bcf86cd799439012",
    currentLeaseId: "507f1f77bcf86cd799439013",
    unitNumber: "A1",
    unitType: "apartment",
    bedrooms: 1,
    bathrooms: 1,
    squareFootage: 700,
    rentAmount: 1200,
    securityDeposit: 1200,
    status: PropertyStatus.AVAILABLE,
  });
  const parsed = unitSchema.parse(normalized);

  assert.equal(parsed._id, undefined);
  assert.equal("currentTenantId" in normalized, false);
  assert.equal("currentLeaseId" in normalized, false);
});

test("partial legacy unit updates preserve existing nested values", () => {
  const normalized = normalizeUnitInput(
    { parkingSpaces: 2, refrigerator: false },
    {
      parking: { included: true, spaces: 1, type: "garage", gated: true },
      appliances: { refrigerator: true, stove: true },
      utilities: { electricity: "included", water: "shared" },
    }
  );

  assert.deepEqual(normalized.parking, {
    included: true,
    spaces: 2,
    type: "garage",
    gated: true,
  });
  assert.deepEqual(normalized.appliances, {
    refrigerator: false,
    stove: true,
  });
  assert.deepEqual(normalized.utilities, {
    electricity: "included",
    water: "shared",
  });
});

test("Property saves use optimistic concurrency", () => {
  assert.equal(Property.schema.get("optimisticConcurrency"), true);
});

test("unit occupancy policy protects active and pending lease claims", () => {
  assert.equal(
    evaluateUnitOccupancyPolicy(PropertyStatus.AVAILABLE, [LeaseStatus.ACTIVE]),
    "active_requires_occupied"
  );
  assert.equal(
    evaluateUnitOccupancyPolicy(PropertyStatus.MAINTENANCE, [
      LeaseStatus.PENDING_SIGNATURE,
    ]),
    "reservation_requires_available"
  );
  assert.equal(
    evaluateUnitOccupancyPolicy(PropertyStatus.OCCUPIED, []),
    "occupied_requires_active"
  );
  assert.equal(
    evaluateUnitOccupancyPolicy(PropertyStatus.AVAILABLE, [
      LeaseStatus.PENDING,
    ]),
    null
  );
});

test("manual unit status controls never manufacture occupancy", () => {
  assert.deepEqual(MANUALLY_ASSIGNABLE_UNIT_STATUSES, [
    PropertyStatus.AVAILABLE,
    PropertyStatus.MAINTENANCE,
    PropertyStatus.UNAVAILABLE,
  ]);
  assert.equal(
    isUnitStatusManuallyAssignable(PropertyStatus.OCCUPIED),
    false
  );
  assert.equal(
    isUnitStatusManuallyAssignable(PropertyStatus.MAINTENANCE),
    true
  );
});
