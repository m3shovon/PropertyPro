import assert from "node:assert/strict";
import test from "node:test";
import { computeLateFee } from "@/lib/services/late-fee-automation.service";

test("late-fee modes share the same grace-period boundary", () => {
  for (const feeType of ["fixed", "percentage", "daily", "tiered"] as const) {
    assert.equal(
      computeLateFee(1_000, 5, {
        enabled: true,
        gracePeriodDays: 5,
        feeType,
        feeAmount: 10,
        tiers: [{ daysOverdue: 5, amount: 25 }],
      }),
      0
    );
  }
});

test("daily fees use feeAmount when no extended daily rate is supplied", () => {
  assert.equal(
    computeLateFee(1_000, 10, {
      enabled: true,
      gracePeriodDays: 5,
      feeType: "daily",
      feeAmount: 2,
    }),
    10
  );
});

test("tiered fees select the latest reached threshold", () => {
  assert.equal(
    computeLateFee(1_000, 12, {
      enabled: true,
      gracePeriodDays: 5,
      feeType: "tiered",
      feeAmount: 0,
      tiers: [
        { daysOverdue: 6, amount: 25 },
        { daysOverdue: 10, amount: 40, percentage: 5 },
      ],
    }),
    50
  );
});

test("minimum and maximum late-fee guards are applied consistently", () => {
  assert.equal(
    computeLateFee(1_000, 10, {
      enabled: true,
      gracePeriodDays: 5,
      feeType: "fixed",
      feeAmount: 1,
      minFeeAmount: 20,
    }),
    20
  );
  assert.equal(
    computeLateFee(1_000, 10, {
      enabled: true,
      gracePeriodDays: 5,
      feeType: "percentage",
      feeAmount: 10,
      maxFeeAmount: 75,
    }),
    75
  );
});

test("compoundDaily preserves the established recurring-fee contract", () => {
  assert.equal(
    computeLateFee(1_000, 8, {
      enabled: true,
      gracePeriodDays: 5,
      feeType: "fixed",
      feeAmount: 10,
      compoundDaily: true,
    }),
    30
  );
});
