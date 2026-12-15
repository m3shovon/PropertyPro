import assert from "node:assert/strict";
import test from "node:test";
import { PaymentStatus, PaymentType } from "@/types";
import {
  financeMoney,
  revenueReceiptAmount,
} from "@/lib/finance/revenue-receipts";

const depositInvoiceId = "deposit-invoice";

test("security-deposit receipts remain cash inflows but are not revenue", () => {
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PAID,
      type: PaymentType.SECURITY_DEPOSIT,
      amount: 1_000,
      amountPaid: 1_000,
      securityDepositInvoiceIds: [],
    }),
    0,
  );
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PAID,
      type: PaymentType.INVOICE,
      invoiceId: depositInvoiceId,
      amount: 1_000,
      amountPaid: 1_000,
      securityDepositInvoiceIds: [depositInvoiceId],
    }),
    0,
  );
});

test("mixed allocations recognize only the non-deposit revenue portion", () => {
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PAID,
      type: PaymentType.INVOICE,
      amount: 1_500,
      amountPaid: 1_500,
      allocations: [
        { invoiceId: depositInvoiceId, amount: 500 },
        { invoiceId: "rent-invoice", amount: 1_000 },
      ],
      securityDepositInvoiceIds: [depositInvoiceId],
    }),
    1_000,
  );
});

test("partial revenue uses received cash and all values normalize to cents", () => {
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PARTIAL,
      type: PaymentType.RENT,
      amount: 1_000,
      amountPaid: 250.555,
      securityDepositInvoiceIds: [],
    }),
    250.56,
  );
  assert.equal(financeMoney(880.6700000000001), 880.67);
});

test("completed receipts prefer recorded cash over the requested amount", () => {
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PAID,
      type: PaymentType.RENT,
      amount: 1_000,
      amountPaid: 400,
      securityDepositInvoiceIds: [],
    }),
    400,
  );
  assert.equal(
    revenueReceiptAmount({
      status: PaymentStatus.PAID,
      type: PaymentType.RENT,
      amount: 1_000,
      securityDepositInvoiceIds: [],
    }),
    1_000,
  );
});
