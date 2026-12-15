import assert from "node:assert/strict";
import test from "node:test";
import {
  describeClashingLease,
  unitReservationKey,
  PENDING_RESERVATION_LEASE_STATUSES,
  UNIT_CLAIMING_LEASE_STATUSES,
} from "@/lib/leases/unit-availability";
import { UNIT_RESERVING_LEASE_STATUSES } from "@/lib/leases/lifecycle-algorithms";
import { LeaseStatus } from "@/types";

test("unit reservations are scoped by property and embedded unit", () => {
  assert.equal(unitReservationKey("property-1", "unit-1"), "property-1:unit-1");
  assert.notEqual(
    unitReservationKey("property-1", "unit-1"),
    unitReservationKey("property-2", "unit-1")
  );
});

test("creating a lease subtracts drafts that displaying availability does not", () => {
  // The whole point of the second set: a draft leaves the unit on the market
  // (so it stays out of the reserving set) but still blocks a second lease
  // being created over the same dates.
  assert.ok(!UNIT_RESERVING_LEASE_STATUSES.includes(LeaseStatus.DRAFT as never));
  assert.ok(UNIT_CLAIMING_LEASE_STATUSES.includes(LeaseStatus.DRAFT as never));

  // Claiming is a strict superset — nothing that reserves a unit may be
  // dropped from the check that guards creation.
  for (const status of UNIT_RESERVING_LEASE_STATUSES) {
    assert.ok(
      UNIT_CLAIMING_LEASE_STATUSES.includes(status as never),
      `${status} reserves a unit but would not block a clashing lease`
    );
  }

  // Ended leases release the unit and must never block anything.
  for (const status of [
    LeaseStatus.TERMINATED,
    LeaseStatus.EXPIRED,
  ] as const) {
    assert.ok(!UNIT_CLAIMING_LEASE_STATUSES.includes(status as never));
  }
});

test("pending reservations are the reserving statuses that leave the unit AVAILABLE", () => {
  // ACTIVE flips the unit to OCCUPIED, so it is visible in the unit itself and
  // must not be double-counted by readers that subtract this set by hand.
  assert.ok(
    !PENDING_RESERVATION_LEASE_STATUSES.includes(LeaseStatus.ACTIVE as never)
  );
  for (const status of PENDING_RESERVATION_LEASE_STATUSES) {
    assert.ok(UNIT_RESERVING_LEASE_STATUSES.includes(status as never));
  }
});

test("a clashing lease is described by what it actually is", () => {
  const base = {
    _id: "lease-1",
    startDate: new Date("2026-01-01"),
    endDate: new Date("2026-12-31"),
  };

  // The number is what staff search for, so it survives into the message.
  assert.equal(
    describeClashingLease({
      ...base,
      status: LeaseStatus.DRAFT,
      leaseNumber: "PP-L-0007",
    }),
    "A draft lease (PP-L-0007)"
  );
  // A draft nobody has numbered yet still has to be nameable.
  assert.equal(
    describeClashingLease({ ...base, status: LeaseStatus.DRAFT }),
    "A draft lease"
  );
  // An active tenancy and a deal out for signature need different words —
  // one means "someone lives there", the other "someone is about to".
  assert.equal(
    describeClashingLease({ ...base, status: LeaseStatus.ACTIVE }),
    "An active lease"
  );
  assert.equal(
    describeClashingLease({ ...base, status: LeaseStatus.PENDING_SIGNATURE }),
    "A lease awaiting signature"
  );
});
