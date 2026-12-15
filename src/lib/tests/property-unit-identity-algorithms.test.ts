import assert from "node:assert/strict";
import test from "node:test";
import { PropertyStatus } from "@/types";
import {
  mapPropertyUnitsPreservingIdentity,
  mergePropertyUnitsWithExisting,
} from "@/lib/properties/unit-identity";

test("explicit unit ids are reserved before unit-number fallbacks", () => {
  const existingId = "507f1f77bcf86cd799439011";
  const { mappedUnits, preservedIds } = mapPropertyUnitsPreservingIdentity(
    [
      {
        unitNumber: "1",
        status: PropertyStatus.AVAILABLE,
        label: "new unit",
      },
      {
        _id: existingId,
        unitNumber: "2",
        status: PropertyStatus.AVAILABLE,
        label: "renamed original",
      },
    ],
    [
      {
        _id: existingId,
        unitNumber: "1",
        status: PropertyStatus.OCCUPIED,
        currentTenantId: "tenant-1",
        currentLeaseId: "lease-1",
      },
    ]
  );

  assert.equal(mappedUnits[0]._id, undefined);
  assert.equal(mappedUnits[1]._id, existingId);
  assert.equal(mappedUnits[1].status, PropertyStatus.OCCUPIED);
  assert.equal(mappedUnits[1].currentLeaseId, "lease-1");
  assert.deepEqual([...preservedIds], [existingId]);
});

test("unknown ids are stripped and cannot be persisted", () => {
  const { mappedUnits, preservedIds } = mapPropertyUnitsPreservingIdentity(
    [
      {
        _id: "507f1f77bcf86cd799439099",
        unitNumber: "new",
        status: PropertyStatus.OCCUPIED,
      },
    ],
    []
  );

  assert.equal(mappedUnits[0]._id, undefined);
  assert.equal(mappedUnits[0].status, PropertyStatus.AVAILABLE);
  assert.equal(preservedIds.size, 0);
});

test("merge preserves detail fields a partial payload omits", () => {
  const existingId = "507f1f77bcf86cd799439011";
  const availableFrom = new Date("2026-08-01T00:00:00.000Z");
  const merged = mergePropertyUnitsWithExisting(
    [
      {
        _id: existingId,
        unitNumber: "1A",
        unitType: "apartment",
        bedrooms: 2,
        bathrooms: 1,
        squareFootage: 900,
        rentAmount: 1500,
        securityDeposit: 1500,
        status: PropertyStatus.AVAILABLE,
        images: ["https://cdn.example.com/new.png"],
      },
    ],
    [
      {
        _id: existingId,
        unitNumber: "1A",
        rentAmount: 1200,
        status: PropertyStatus.AVAILABLE,
        notes: "Corner unit",
        balcony: true,
        appliances: { refrigerator: true, stove: true },
        parking: { included: true, spaces: 2, type: "garage" },
        utilities: { electricity: "included" },
        attachments: [
          {
            fileName: "floorplan.pdf",
            fileUrl: "https://cdn.example.com/floorplan.pdf",
            fileSize: 1024,
            fileType: "application/pdf",
          },
        ],
        availableFrom,
        images: ["https://cdn.example.com/old.png"],
      },
    ]
  );

  // Submitted fields win
  assert.equal(merged[0].rentAmount, 1500);
  assert.deepEqual(merged[0].images, ["https://cdn.example.com/new.png"]);
  // Omitted detail fields survive instead of being re-defaulted
  assert.equal(merged[0].notes, "Corner unit");
  assert.equal(merged[0].balcony, true);
  assert.deepEqual(merged[0].appliances, { refrigerator: true, stove: true });
  assert.equal(merged[0].parking.spaces, 2);
  assert.equal(merged[0].utilities.electricity, "included");
  assert.equal(merged[0].attachments.length, 1);
  assert.equal(merged[0].availableFrom, availableFrom);
  // Identity survives for the post-validation mapping to re-claim
  assert.equal(merged[0]._id, existingId);
});

test("merge strips lease-owned occupancy fields in both directions", () => {
  const existingId = "507f1f77bcf86cd799439011";
  const merged = mergePropertyUnitsWithExisting(
    [
      {
        _id: existingId,
        unitNumber: "1A",
        status: PropertyStatus.AVAILABLE,
        currentTenantId: "forged-tenant",
        currentLeaseId: "forged-lease",
      },
    ],
    [
      {
        _id: existingId,
        unitNumber: "1A",
        status: PropertyStatus.OCCUPIED,
        currentTenantId: "tenant-1",
        currentLeaseId: "lease-1",
      },
    ]
  );

  // Occupancy back-references belong to the lease lifecycle; the identity
  // mapping re-adds them from the existing unit after validation.
  assert.equal("currentTenantId" in merged[0], false);
  assert.equal("currentLeaseId" in merged[0], false);
});

test("merge claims match the identity mapping's claims", () => {
  const existingId = "507f1f77bcf86cd799439011";
  const existingUnits = [
    { _id: existingId, unitNumber: "1", status: PropertyStatus.AVAILABLE },
  ];
  // A number-only row must not steal the id claimed explicitly by a later row.
  const incoming = [
    { unitNumber: "1", status: PropertyStatus.AVAILABLE },
    { _id: existingId, unitNumber: "2", status: PropertyStatus.AVAILABLE },
  ];

  const merged = mergePropertyUnitsWithExisting(incoming, existingUnits);
  assert.equal(merged[0]._id, undefined);
  assert.equal(merged[1]._id, existingId);

  // Feeding the merge output through the identity mapping resolves the exact
  // same pairs, so identity is stable across the two-step pipeline.
  const { mappedUnits } = mapPropertyUnitsPreservingIdentity(
    merged,
    existingUnits
  );
  assert.equal(mappedUnits[0]._id, undefined);
  assert.equal(String(mappedUnits[1]._id), existingId);
});

test("merge normalizes new units without inventing identity", () => {
  const merged = mergePropertyUnitsWithExisting(
    [
      {
        unitNumber: "3C",
        status: PropertyStatus.OCCUPIED,
        parkingIncluded: true,
        parkingSpaces: 1,
        availableFrom: "2026-09-01",
      },
    ],
    []
  );

  assert.equal(merged[0]._id, undefined);
  // Legacy flat parking flags are normalized into the nested shape
  assert.equal(merged[0].parking.included, true);
  assert.equal(merged[0].parking.spaces, 1);
  // Date strings become Date instances so schema validation accepts them
  assert.ok(merged[0].availableFrom instanceof Date);
});
