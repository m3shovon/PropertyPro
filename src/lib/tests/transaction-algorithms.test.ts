import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTransactionSort,
  escapeTransactionSearch,
  MIXED_TRANSACTION_CATEGORY,
  normalizePaymentTransactionCategory,
  parseTransactionQuery,
  paymentTransactionCashAmount,
  signedTransactionAmount,
  TRANSACTION_CATEGORY_FILTERS,
} from "@/lib/transactions/transaction-algorithms";
import {
  ExpenseCategory,
  InvoiceType,
  PaymentStatus,
  PaymentType,
  TransactionType,
} from "@/types";
import { Payment } from "@/models";
import { transactionService } from "@/lib/services/transaction.service";

test("payment transaction rows use actual received cash", () => {
  assert.equal(
    paymentTransactionCashAmount({
      status: PaymentStatus.PAID,
      amount: 1_000,
      amountPaid: 1_000,
    }),
    1_000,
  );
  assert.equal(
    paymentTransactionCashAmount({
      status: PaymentStatus.PARTIAL,
      amount: 1_000,
      amountPaid: 400,
    }),
    400,
  );
  assert.equal(
    paymentTransactionCashAmount({
      status: PaymentStatus.PENDING,
      amount: 1_000,
      amountPaid: 0,
    }),
    0,
  );
});

test("canonical refunds preserve gross receipt while legacy refunds invent no cash", () => {
  assert.equal(
    paymentTransactionCashAmount({
      status: PaymentStatus.REFUNDED,
      amount: 100,
      amountPaid: 100,
      hasCompletedRefund: true,
    }),
    100,
  );
  assert.equal(
    paymentTransactionCashAmount({
      status: PaymentStatus.REFUNDED,
      amount: 100,
      amountPaid: 100,
      hasCompletedRefund: false,
    }),
    0,
  );
});

test("invoice-first payments inherit the economic invoice category", () => {
  assert.equal(
    normalizePaymentTransactionCategory(PaymentType.INVOICE, [
      InvoiceType.RENT,
    ]),
    InvoiceType.RENT,
  );
  assert.equal(
    normalizePaymentTransactionCategory(PaymentType.INVOICE, [
      InvoiceType.RENT,
      InvoiceType.RENT,
    ]),
    InvoiceType.RENT,
  );
  assert.equal(
    normalizePaymentTransactionCategory(PaymentType.INVOICE, [
      InvoiceType.RENT,
      InvoiceType.LATE_FEE,
    ]),
    MIXED_TRANSACTION_CATEGORY,
  );
  assert.equal(
    normalizePaymentTransactionCategory(PaymentType.INVOICE, []),
    PaymentType.INVOICE,
  );
});

test("category filters cover all three source taxonomies", () => {
  assert.ok(TRANSACTION_CATEGORY_FILTERS.includes(PaymentType.INVOICE));
  assert.ok(TRANSACTION_CATEGORY_FILTERS.includes(InvoiceType.WATER_SEWER));
  assert.ok(TRANSACTION_CATEGORY_FILTERS.includes(ExpenseCategory.UTILITIES));
  assert.ok(TRANSACTION_CATEGORY_FILTERS.includes("refund"));
  assert.ok(TRANSACTION_CATEGORY_FILTERS.includes(MIXED_TRANSACTION_CATEGORY));
});

test("signed transaction amounts use source direction, not payment status", () => {
  assert.equal(signedTransactionAmount(TransactionType.INCOME, 100), 100);
  assert.equal(signedTransactionAmount(TransactionType.EXPENSE, 100), -100);
  assert.equal(signedTransactionAmount(TransactionType.CREDIT, 100), -100);
  assert.equal(signedTransactionAmount(TransactionType.INCOME, 0), 0);
});

test("transaction search text is escaped as a literal", () => {
  const input = "invoice [A-1].*+$";
  const regex = new RegExp(escapeTransactionSearch(input), "i");
  assert.ok(regex.test(`Payment for ${input}`));
  assert.ok(!regex.test("invoice A-1 anything"));
});

test("transaction sorting always includes a unique deterministic tie-breaker", () => {
  assert.deepEqual(buildTransactionSort("date", "desc"), {
    _txDate: -1,
    _txSourceType: 1,
    _id: -1,
  });
  assert.deepEqual(buildTransactionSort("amount", "asc"), {
    _txAmount: 1,
    _txSourceType: 1,
    _id: 1,
  });
});

test("transaction query parser supplies safe defaults and an inclusive end date", () => {
  const defaults = parseTransactionQuery(new URLSearchParams());
  assert.equal(defaults.success, true);
  if (!defaults.success) return;
  assert.equal(defaults.data.page, 1);
  assert.equal(defaults.data.limit, 12);
  assert.equal(defaults.data.sortBy, "date");
  assert.equal(defaults.data.sortOrder, "desc");
  assert.equal(defaults.data.paymentRecordsView, false);

  const allFilters = parseTransactionQuery(
    new URLSearchParams({ type: "all", category: "all" }),
  );
  assert.equal(allFilters.success, true);
  if (!allFilters.success) return;
  assert.equal(allFilters.data.type, undefined);
  assert.equal(allFilters.data.category, undefined);

  const parsed = parseTransactionQuery(
    new URLSearchParams({
      limit: "500",
      category: InvoiceType.RENT,
      propertyId: "507f1f77bcf86cd799439011",
      endDate: "2026-07-20",
      view: "payments",
    }),
  );
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  assert.equal(parsed.data.limit, 100);
  assert.equal(parsed.data.paymentRecordsView, true);
  assert.equal(parsed.data.endDate?.toISOString(), "2026-07-20T23:59:59.999Z");
});

test("transaction query parser rejects malformed filters", () => {
  const cases = [
    new URLSearchParams({ page: "0" }),
    new URLSearchParams({ limit: "-1" }),
    new URLSearchParams({ propertyId: "not-an-object-id" }),
    new URLSearchParams({ startDate: "not-a-date" }),
    new URLSearchParams({ sortBy: "tenant" }),
    new URLSearchParams({ sortOrder: "sideways" }),
    new URLSearchParams({ type: "not-a-type" }),
    new URLSearchParams({ category: "not-a-category" }),
    new URLSearchParams({ view: "everything" }),
    new URLSearchParams({
      startDate: "2026-07-21",
      endDate: "2026-07-20",
    }),
  ];

  for (const params of cases) {
    assert.equal(parseTransactionQuery(params).success, false);
  }
});

test("payment-record aggregation contains receipts and refunds with one cash contract", async () => {
  const originalAggregate = Payment.aggregate;
  let capturedPipeline: any[] = [];
  Payment.aggregate = (async (pipeline: any[]) => {
    capturedPipeline = pipeline;
    return [{ transactions: [], summary: [] }];
  }) as typeof Payment.aggregate;

  try {
    await transactionService.getUnifiedTransactions({
      page: 1,
      limit: 12,
      bankOnly: false,
      sourceType: "payment",
      sortBy: "date",
      sortOrder: "desc",
    });
  } finally {
    Payment.aggregate = originalAggregate;
  }

  const unionCollections = capturedPipeline
    .filter((stage) => stage.$unionWith)
    .map((stage) => stage.$unionWith.coll);
  assert.deepEqual(unionCollections, ["paymentrefunds"]);

  const paymentProjection = capturedPipeline.find(
    (stage) => stage.$project?._txSourceType === "payment",
  )?.$project;
  assert.ok(paymentProjection);
  assert.deepEqual(
    paymentProjection._txAmount,
    paymentProjection._txReceived,
  );
  assert.deepEqual(paymentProjection._txId, {
    $concat: ["payment:", { $toString: "$_id" }],
  });
  const referencePolicy = JSON.stringify(paymentProjection._txReference);
  for (const field of [
    "$stripePaymentIntentId",
    "$paypalCaptureId",
    "$razorpayPaymentId",
    "$paystackReference",
    "$paymentHistory.transactionId",
  ]) {
    assert.ok(referencePolicy.includes(field));
  }

  const refundUnion = capturedPipeline.find(
    (stage) => stage.$unionWith?.coll === "paymentrefunds",
  );
  const refundProjection = refundUnion.$unionWith.pipeline.find(
    (stage: any) => stage.$project?._txSourceType === "refund",
  ).$project;
  assert.deepEqual(refundProjection._txId, {
    $concat: ["refund:", { $toString: "$_id" }],
  });
  assert.deepEqual(refundProjection._txSourceId, {
    $toString: "$paymentId",
  });

  const facet = capturedPipeline.find((stage) => stage.$facet)?.$facet;
  assert.deepEqual(facet.transactions[0], {
    $sort: {
      _txDate: -1,
      _txSourceType: 1,
      _id: -1,
    },
  });
});
