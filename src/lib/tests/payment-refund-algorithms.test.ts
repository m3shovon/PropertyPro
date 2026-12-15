import assert from "node:assert/strict";
import test from "node:test";
import { PaymentMethod } from "@/types";
import {
  getRefundableReceivedAmount,
  normalizeProviderRefundStatus,
  refundAmountsMatch,
  resolveRefundProvider,
} from "@/lib/payments/refund-algorithms";

test("stored gateway references select the rail that moved the money", () => {
  assert.deepEqual(
    resolveRefundProvider({
      paymentMethod: PaymentMethod.CREDIT_CARD,
      stripePaymentIntentId: "pi_123",
    }),
    { provider: "stripe", providerPaymentId: "pi_123" },
  );
  assert.deepEqual(
    resolveRefundProvider({
      paymentMethod: PaymentMethod.PAYPAL,
      paypalCaptureId: "CAPTURE-1",
    }),
    { provider: "paypal", providerPaymentId: "CAPTURE-1" },
  );
});

test("online methods cannot silently fall back to a manual book reversal", () => {
  assert.deepEqual(
    resolveRefundProvider({ paymentMethod: PaymentMethod.PAYSTACK }),
    { provider: "paystack", missingRequiredReference: true },
  );
  assert.deepEqual(
    resolveRefundProvider({ paymentMethod: PaymentMethod.RAZORPAY }),
    { provider: "razorpay", missingRequiredReference: true },
  );
});

test("external receipts without a gateway reference require manual evidence", () => {
  assert.deepEqual(
    resolveRefundProvider({ paymentMethod: PaymentMethod.BANK_TRANSFER }),
    { provider: "manual" },
  );
});

test("only terminal provider success states can finalize the books", () => {
  assert.equal(normalizeProviderRefundStatus("stripe", "succeeded"), "succeeded");
  assert.equal(normalizeProviderRefundStatus("paypal", "COMPLETED"), "succeeded");
  assert.equal(normalizeProviderRefundStatus("razorpay", "processed"), "succeeded");
  assert.equal(normalizeProviderRefundStatus("paystack", "pending"), "pending");
  assert.equal(normalizeProviderRefundStatus("razorpay", "pending"), "pending");
  assert.equal(normalizeProviderRefundStatus("paypal", "DENIED"), "failed");
  assert.equal(normalizeProviderRefundStatus("stripe", "unknown"), "pending");
});

test("refund amount uses money received for partial payments", () => {
  assert.equal(getRefundableReceivedAmount({ amount: 500, amountPaid: 125.5 }), 125.5);
  assert.equal(getRefundableReceivedAmount({ amount: 500, amountPaid: 0 }), 500);
  assert.equal(getRefundableReceivedAmount({ amount: 0, amountPaid: 0 }), 0);
});

test("provider amount must match local received cash before book reversal", () => {
  assert.equal(refundAmountsMatch(125.5, 125.5), true);
  assert.equal(refundAmountsMatch(125.5, 125.49), false);
  assert.equal(refundAmountsMatch(125.5, undefined), false);
});
