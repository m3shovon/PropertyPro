import assert from "node:assert/strict";
import test from "node:test";
import { leaseRenewalSchema } from "@/lib/validations";

test("lease renewal input requires a valid end date", () => {
  assert.equal(leaseRenewalSchema.safeParse({}).success, false);
  assert.equal(
    leaseRenewalSchema.safeParse({ newEndDate: "not-a-date" }).success,
    false
  );
  const valid = leaseRenewalSchema.safeParse({
    newStartDate: "2027-01-01",
    newEndDate: "2027-12-31",
    newTerms: { rentAmount: 2500 },
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.newEndDate instanceof Date, true);
    assert.equal(valid.data.newTerms?.rentAmount, 2500);
  }
});
