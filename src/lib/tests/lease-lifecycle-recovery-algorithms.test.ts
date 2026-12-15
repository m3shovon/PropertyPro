import assert from "node:assert/strict";
import test from "node:test";
import { Types } from "mongoose";
import { Property } from "@/models";
import { leaseLifecycleDAL } from "@/lib/dal/lease-lifecycle.dal";
import { PropertyStatus } from "@/types";

test("ended-lease recovery conditionally releases only its own unit claim", async () => {
  const propertyId = new Types.ObjectId();
  const unitId = new Types.ObjectId();
  const leaseId = new Types.ObjectId();
  const tenantId = new Types.ObjectId();
  const originalFindById = Property.findById;
  const originalUpdateOne = Property.updateOne;
  const dal = leaseLifecycleDAL as any;
  const originalCloseMaintenance = dal.closeMaintenance;
  const updates: any[] = [];
  const events: string[] = [];
  const property = {
    _id: propertyId,
    status: PropertyStatus.OCCUPIED,
    units: [
      {
        _id: unitId,
        status: PropertyStatus.OCCUPIED,
        currentTenantId: tenantId,
        currentLeaseId: leaseId,
      },
    ],
  };
  const lease = {
    _id: leaseId,
    propertyId,
    unitId,
    tenantId,
    handleLeaseStatusSideEffects: async () => {
      events.push("side-effects");
    },
  };

  try {
    Property.findById = (() => ({
      session: () => ({ lean: async () => property }),
    })) as any;
    Property.updateOne = (async (...args: any[]) => {
      updates.push(args);
      return { matchedCount: 1 };
    }) as any;
    dal.closeMaintenance = async () => {
      events.push("maintenance");
    };

    await dal.reconcileEndedLease(lease);

    assert.equal(updates.length, 1);
    assert.equal(
      String(updates[0][0].units.$elemMatch.currentLeaseId),
      String(leaseId)
    );
    assert.equal(
      updates[0][1].$set["units.$.status"],
      PropertyStatus.AVAILABLE
    );
    assert.equal(updates[0][1].$set.status, PropertyStatus.AVAILABLE);
    assert.equal(updates[0][1].$unset["units.$.currentLeaseId"], 1);
    assert.equal(updates[0][1].$inc.__v, 1);
    assert.deepEqual(events, ["side-effects", "maintenance"]);

    property.units[0].currentLeaseId = new Types.ObjectId();
    updates.length = 0;
    events.length = 0;

    await dal.reconcileEndedLease(lease);

    assert.equal(updates.length, 0);
    assert.deepEqual(events, ["side-effects", "maintenance"]);
  } finally {
    Property.findById = originalFindById;
    Property.updateOne = originalUpdateOne;
    dal.closeMaintenance = originalCloseMaintenance;
  }
});

test("atomic activation claims advance the Property version key", async () => {
  const propertyId = new Types.ObjectId();
  const unitId = new Types.ObjectId();
  const leaseId = new Types.ObjectId();
  const tenantId = new Types.ObjectId();
  const originalUpdateOne = Property.updateOne;
  const dal = leaseLifecycleDAL as any;
  let capturedUpdate: any;

  try {
    Property.updateOne = (async (_filter: unknown, update: unknown) => {
      capturedUpdate = update;
      return { matchedCount: 1 };
    }) as any;

    await dal.claimUnitForActivation(
      { _id: leaseId, propertyId, unitId, tenantId },
      {
        propertyStatus: PropertyStatus.AVAILABLE,
        unitStatus: PropertyStatus.AVAILABLE,
        occupiedPropertyStatus: PropertyStatus.OCCUPIED,
      }
    );

    assert.equal(capturedUpdate.$inc.__v, 1);
  } finally {
    Property.updateOne = originalUpdateOne;
  }
});
