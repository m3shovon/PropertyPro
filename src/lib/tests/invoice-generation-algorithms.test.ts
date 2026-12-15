import assert from "node:assert/strict";
import test from "node:test";
import { InvoiceStatus } from "@/types";
import {
  getAdvancePaymentConfigError,
  getGeneratedInvoiceStatus,
  shouldEmailGeneratedInvoice,
} from "@/lib/invoice/generation-algorithms";

const now = new Date(2026, 6, 16, 12, 0, 0);

test("automatic generation never issues an invoice before its issue date", () => {
  assert.equal(
    getGeneratedInvoiceStatus(new Date(2026, 6, 17), true, now),
    InvoiceStatus.SCHEDULED
  );
  assert.equal(
    getGeneratedInvoiceStatus(new Date(2026, 6, 16), true, now),
    InvoiceStatus.ISSUED
  );
  assert.equal(
    getGeneratedInvoiceStatus(new Date(2026, 6, 15), false, now),
    InvoiceStatus.SCHEDULED
  );
});

test("automatic delivery excludes future and terminal invoices", () => {
  assert.equal(
    shouldEmailGeneratedInvoice(
      InvoiceStatus.SCHEDULED,
      new Date(2026, 6, 17),
      now
    ),
    false
  );
  assert.equal(
    shouldEmailGeneratedInvoice(
      InvoiceStatus.SCHEDULED,
      new Date(2026, 6, 16),
      now
    ),
    true
  );
  assert.equal(
    shouldEmailGeneratedInvoice(
      InvoiceStatus.CANCELLED,
      new Date(2026, 6, 15),
      now
    ),
    false
  );
  assert.equal(
    shouldEmailGeneratedInvoice(
      InvoiceStatus.PAID,
      new Date(2026, 6, 15),
      now
    ),
    false
  );
});

test("unsupported advance-payment schedules are rejected before generation", () => {
  assert.equal(getAdvancePaymentConfigError(0), undefined);
  assert.match(getAdvancePaymentConfigError(1) || "", /not supported/i);
  assert.match(getAdvancePaymentConfigError(1.5) || "", /integer/i);
  assert.match(getAdvancePaymentConfigError(-1) || "", /non-negative/i);
});
