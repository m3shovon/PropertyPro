import assert from "node:assert/strict";
import test from "node:test";
import {
  buildInvoiceGatewayAttemptKey,
  canReuseInvoiceGatewayAttempt,
} from "@/lib/payments/gateway-attempts";
import { PaymentStatus } from "@/types";
import { fromMinorUnits, toMinorUnits } from "@/lib/payments/amounts";
import { Payment } from "@/models";

test("gateway amount conversion preserves two- and zero-decimal currencies", () => {
  assert.equal(toMinorUnits(29.75, "USD"), 2975);
  assert.equal(fromMinorUnits(2975, "usd"), 29.75);
  assert.equal(toMinorUnits(2975, "JPY"), 2975);
  assert.equal(fromMinorUnits(2975, "jpy"), 2975);
});

test("invoice gateway attempt key defines one stable slot per invoice", () => {
  assert.equal(
    buildInvoiceGatewayAttemptKey("invoice-1"),
    "invoice:invoice-1",
  );
  assert.equal(
    buildInvoiceGatewayAttemptKey("invoice-2"),
    "invoice:invoice-2",
  );
});

test("only a matching in-flight provider attempt is reusable", () => {
  const attempt = {
    amount: 500,
    status: PaymentStatus.PENDING,
    gatewayAttempt: {
      key: "key",
      provider: "paypal" as const,
      balanceSnapshot: 500,
    },
  };

  assert.equal(canReuseInvoiceGatewayAttempt(attempt, "paypal", 500), true);
  assert.equal(canReuseInvoiceGatewayAttempt(attempt, "stripe", 500), false);
  assert.equal(canReuseInvoiceGatewayAttempt(attempt, "paypal", 400), false);
  assert.equal(
    canReuseInvoiceGatewayAttempt(
      { ...attempt, status: PaymentStatus.OVERDUE },
      "paypal",
      500,
    ),
    true,
  );
  assert.equal(
    canReuseInvoiceGatewayAttempt(
      { ...attempt, status: PaymentStatus.PAID },
      "paypal",
      500,
    ),
    false,
  );
});

test("payment schema enforces one active gateway attempt per invoice", () => {
  const activeIndex = Payment.schema
    .indexes()
    .find(([, options]) => options.name === "active_invoice_gateway_attempt");

  assert.ok(activeIndex);
  const [spec, options] = activeIndex;
  assert.deepEqual(spec, { "gatewayAttempt.key": 1 });
  assert.equal(options.unique, true);
  assert.deepEqual(
    (options.partialFilterExpression as { status?: { $in?: string[] } })
      ?.status?.$in,
    [PaymentStatus.PENDING, PaymentStatus.OVERDUE],
  );
});
