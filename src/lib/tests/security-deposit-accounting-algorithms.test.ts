import assert from "node:assert/strict";
import test from "node:test";
import { SecurityDepositStatus } from "@/types";
import {
  securityDepositAvailableRefund,
  securityDepositCollectionStatus,
  securityDepositSettlementStatus,
} from "@/lib/security-deposits/accounting";

test("collection status follows canonical invoice cash received", () => {
  assert.equal(
    securityDepositCollectionStatus(1000, 0),
    SecurityDepositStatus.PENDING,
  );
  assert.equal(
    securityDepositCollectionStatus(1000, 250),
    SecurityDepositStatus.PARTIALLY_COLLECTED,
  );
  assert.equal(
    securityDepositCollectionStatus(1000, 1000),
    SecurityDepositStatus.COLLECTED,
  );
});

test("available refund is held cash minus deductions and prior returns", () => {
  assert.equal(
    securityDepositAvailableRefund({
      collectedAmount: 1000,
      totalDeductions: 175.25,
    }),
    824.75,
  );
});

test("settlement distinguishes full return, deduction settlement, and forfeiture", () => {
  assert.equal(
    securityDepositSettlementStatus({
      collectedAmount: 1000,
      totalDeductions: 0,
      refundAmount: 1000,
    }),
    SecurityDepositStatus.FULLY_REFUNDED,
  );
  assert.equal(
    securityDepositSettlementStatus({
      collectedAmount: 1000,
      totalDeductions: 200,
      refundAmount: 800,
    }),
    SecurityDepositStatus.PARTIALLY_REFUNDED,
  );
  assert.equal(
    securityDepositSettlementStatus({
      collectedAmount: 1000,
      totalDeductions: 1000,
      refundAmount: 0,
    }),
    SecurityDepositStatus.FORFEITED,
  );
});

test("an unsettled residual cannot be mislabeled as refunded", () => {
  assert.throws(
    () =>
      securityDepositSettlementStatus({
        collectedAmount: 1000,
        totalDeductions: 0,
        refundAmount: 500,
      }),
    /do not settle/,
  );
});
