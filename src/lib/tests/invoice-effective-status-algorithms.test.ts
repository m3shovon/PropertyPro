import assert from "node:assert/strict";
import test from "node:test";
import { InvoiceStatus } from "@/types";
import {
  buildEffectiveOverdueInvoiceExpression,
  buildEffectiveOverdueInvoiceFilter,
  computeEffectiveInvoiceStatus,
} from "@/lib/invoice/invoice-shared";

const now = new Date("2026-07-13T12:00:00.000Z");

test("past-due open invoices are effectively overdue even before status persistence", () => {
  assert.equal(
    computeEffectiveInvoiceStatus(
      {
        status: InvoiceStatus.ISSUED,
        totalAmount: 1000,
        amountPaid: 250,
        balanceRemaining: 750,
        dueDate: "2026-07-12T12:00:00.000Z",
      },
      now,
    ),
    InvoiceStatus.OVERDUE,
  );
});

test("effective overdue database predicates share the same due, balance, and terminal-status rules", () => {
  assert.deepEqual(buildEffectiveOverdueInvoiceFilter(now), {
    status: { $ne: InvoiceStatus.CANCELLED },
    balanceRemaining: { $gt: 0 },
    dueDate: { $lt: now },
  });

  assert.deepEqual(buildEffectiveOverdueInvoiceExpression(now), {
    $and: [
      { $ne: ["$status", InvoiceStatus.CANCELLED] },
      { $gt: [{ $ifNull: ["$balanceRemaining", 0] }, 0] },
      { $lt: ["$dueDate", now] },
    ],
  });
});
