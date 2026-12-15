import assert from "node:assert/strict";
import test from "node:test";
import { Types } from "mongoose";
import { resolveReferenceId } from "@/lib/leases/reference-id";

test("lease reference ids resolve strings and MongoDB ObjectIds", () => {
  const objectId = new Types.ObjectId();

  assert.equal(resolveReferenceId("tenant-1"), "tenant-1");
  assert.equal(resolveReferenceId(objectId), objectId.toHexString());
});

test("lease reference ids resolve populated and nested user references", () => {
  const objectId = new Types.ObjectId();

  assert.equal(
    resolveReferenceId({ _id: objectId, firstName: "Tenant" }),
    objectId.toHexString()
  );
  assert.equal(
    resolveReferenceId({ userId: { _id: objectId } }),
    objectId.toHexString()
  );
});

test("self-referencing and cyclic ids terminate safely", () => {
  const selfReference: Record<string, unknown> = {};
  selfReference._id = selfReference;

  const first: Record<string, unknown> = {};
  const second: Record<string, unknown> = { _id: first };
  first._id = second;

  assert.equal(resolveReferenceId(selfReference), null);
  assert.equal(resolveReferenceId(first), null);
});
