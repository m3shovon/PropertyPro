import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveTenantResidency,
  mergeTenantIdentity,
  splitTenantUpdate,
} from "@/lib/tenants/identity-algorithms";

test("tenant profile enriches data without replacing canonical user identity", () => {
  const result = mergeTenantIdentity(
    {
      _id: "user-1",
      firstName: "Canonical",
      moveInDate: new Date("2026-01-01"),
      documents: ["legacy.pdf"],
    },
    {
      _id: "profile-1",
      userId: "wrong-id",
      moveInDate: new Date("2025-01-01"),
      documents: ["profile.pdf"],
      ssn: "123-45-6789",
    },
    { _id: "metadata-id", userId: "metadata-user" }
  );

  assert.equal(result._id, "user-1");
  assert.equal(result.userId, "user-1");
  assert.equal(result.tenantProfileId, "profile-1");
  assert.deepEqual(result.documents, ["profile.pdf"]);
  assert.equal(result.moveInDate.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(result.ssn, undefined);
});

test("legacy User profile fields remain readable when profile is absent", () => {
  const result = mergeTenantIdentity({
    _id: "user-2",
    documents: ["legacy.pdf"],
    creditScore: 720,
  });
  assert.deepEqual(result.documents, ["legacy.pdf"]);
  assert.equal(result.creditScore, 720);
  assert.equal(result.tenantProfileId, null);
});

test("updates split according to field ownership and ignore residency writes", () => {
  const result = splitTenantUpdate({
    firstName: "Sam",
    creditScore: 700,
    documents: ["one.pdf"],
    moveInDate: new Date(),
    currentLeaseId: "lease-1",
  });
  assert.deepEqual(result.user, { firstName: "Sam" });
  assert.deepEqual(result.profile, {
    creditScore: 700,
    documents: ["one.pdf"],
  });
});

test("active residency chooses the latest active lease deterministically", () => {
  const result = deriveTenantResidency([
    { _id: "old", status: "active", startDate: "2025-01-01" },
    { _id: "new", status: "active", startDate: "2026-01-01" },
    {
      _id: "ended",
      status: "expired",
      startDate: "2024-01-01",
      endDate: "2024-12-31",
    },
  ]);
  assert.equal(result.currentLeaseId, "new");
  assert.equal(result.tenantStatus, "active");
  assert.equal(result.moveOutDate, null);
  assert.equal(result.leaseHistory.length, 3);
});

test("ended residency uses the lease cutoff and termination status", () => {
  const result = deriveTenantResidency([
    {
      _id: "ended",
      status: "terminated",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      terminatedDate: "2026-06-15",
    },
  ]);
  assert.equal(result.currentLeaseId, null);
  assert.equal(result.tenantStatus, "terminated");
  assert.equal(result.moveOutDate?.toISOString(), "2026-06-15T00:00:00.000Z");
});
