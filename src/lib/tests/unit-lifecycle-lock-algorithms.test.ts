import assert from "node:assert/strict";
import test from "node:test";
import { unitLifecycleLockKey } from "@/lib/leases/unit-lifecycle-lock";

test("unit lifecycle locks are shared by every lease targeting the same unit", () => {
  assert.equal(
    unitLifecycleLockKey("property-1", "unit-1"),
    "property-1:unit-1"
  );
  assert.notEqual(
    unitLifecycleLockKey("property-1", "unit-1"),
    unitLifecycleLockKey("property-1", "unit-2")
  );
});
