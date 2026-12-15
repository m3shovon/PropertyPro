/**
 * PropertyPro - Unified Transaction Service
 * Aggregates data from Payment, Invoice, Expense collections
 * using MongoDB aggregation pipelines for performance
 */

import { Types } from "mongoose";
import { Payment } from "@/models";
import {
  PaymentStatus,
  PaymentType,
  InvoiceStatus,
  TransactionType,
  ExpenseStatus,
} from "@/types";
import type { IUnifiedTransaction, ITransactionSummary } from "@/types";
import {
  buildTransactionSort,
  escapeTransactionSearch,
  MIXED_TRANSACTION_CATEGORY,
} from "@/lib/transactions/transaction-algorithms";

export interface TransactionQueryParams {
  page: number;
  limit: number;
  search?: string;
  type?: TransactionType;
  category?: string;
  propertyId?: string;
  // A tenant identity may be keyed by the User _id and/or the Tenant-profile
  // _id (documented identity drift), so callers may pass several ids to match.
  tenantId?: string | string[];
  startDate?: Date;
  endDate?: Date;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  bankOnly?: boolean;
  sourceType?: "payment";
}

export interface TransactionListResult {
  transactions: IUnifiedTransaction[];
  summary: ITransactionSummary;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function getPaymentDescription(payment: any): string {
  const typeLabels: Record<string, string> = {
    [PaymentType.RENT]: "Rent Payment",
    [PaymentType.SECURITY_DEPOSIT]: "Security Deposit",
    [PaymentType.LATE_FEE]: "Late Fee",
    [PaymentType.PET_DEPOSIT]: "Pet Deposit",
    [PaymentType.UTILITY]: "Utility Payment",
    [PaymentType.MAINTENANCE]: "Maintenance Payment",
    [PaymentType.INVOICE]: "Invoice Payment",
    [PaymentType.OTHER]: "Other Payment",
  };
  return typeLabels[payment.type] || "Payment";
}

function transactionMoney(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) / 100 : 0;
}

// Match a tenant by one id (equality) or several (an $in over all their
// identity ids), so drifted Payment/Invoice.tenantId values still resolve.
function buildTenantIdMatch(tenantId: string | string[]): unknown {
  const ids = (Array.isArray(tenantId) ? tenantId : [tenantId]).map(
    (id) => new Types.ObjectId(id)
  );
  return ids.length === 1 ? ids[0] : { $in: ids };
}

export class TransactionService {
  /**
   * Build MongoDB match stage from query params for payments
   */
  private buildPaymentMatch(params: TransactionQueryParams): any {
    const match: any = { deletedAt: null };
    if (params.propertyId)
      match.propertyId = new Types.ObjectId(params.propertyId);
    if (params.tenantId) match.tenantId = buildTenantIdMatch(params.tenantId);
    if (params.bankOnly) {
      match.status = {
        $in: [
          PaymentStatus.PAID,
          PaymentStatus.PARTIAL,
          PaymentStatus.REFUNDED,
        ],
      };
    }
    if (params.startDate || params.endDate) {
      const dateField = params.bankOnly ? "paidDate" : "createdAt";
      match[dateField] = {};
      if (params.startDate) match[dateField].$gte = new Date(params.startDate);
      if (params.endDate) match[dateField].$lte = new Date(params.endDate);
    }
    return match;
  }

  /** Build the match for completed refund cash movements. */
  private buildRefundMatch(params: TransactionQueryParams): any {
    const match: any = { status: "succeeded" };
    if (params.propertyId)
      match.propertyId = new Types.ObjectId(params.propertyId);
    if (params.tenantId) match.tenantId = buildTenantIdMatch(params.tenantId);
    if (params.startDate || params.endDate) {
      match.completedAt = {};
      if (params.startDate) match.completedAt.$gte = new Date(params.startDate);
      if (params.endDate) match.completedAt.$lte = new Date(params.endDate);
    }
    return match;
  }

  /**
   * Build MongoDB match stage for invoices
   */
  private buildInvoiceMatch(params: TransactionQueryParams): any {
    const match: any = { deletedAt: null };
    if (params.propertyId)
      match.propertyId = new Types.ObjectId(params.propertyId);
    if (params.tenantId) match.tenantId = buildTenantIdMatch(params.tenantId);
    if (params.startDate || params.endDate) {
      match.createdAt = {};
      if (params.startDate) match.createdAt.$gte = new Date(params.startDate);
      if (params.endDate) match.createdAt.$lte = new Date(params.endDate);
    }
    return match;
  }

  /**
   * Build MongoDB match stage for expenses
   */
  private buildExpenseMatch(params: TransactionQueryParams): any {
    const match: any = { deletedAt: null };
    if (params.propertyId)
      match.propertyId = new Types.ObjectId(params.propertyId);
    if (params.bankOnly) {
      match.status = ExpenseStatus.PAID;
    }
    if (params.startDate || params.endDate) {
      match.date = {};
      if (params.startDate) match.date.$gte = new Date(params.startDate);
      if (params.endDate) match.date.$lte = new Date(params.endDate);
    }
    return match;
  }

  /**
   * Get unified transactions using MongoDB aggregation pipeline
   */
  async getUnifiedTransactions(
    params: TransactionQueryParams,
  ): Promise<TransactionListResult> {
    const {
      page = 1,
      limit = 12,
      search,
      type,
      category,
      sortBy = "date",
      sortOrder = "desc",
      bankOnly = false,
      sourceType,
    } = params;

    const isIncomeOnly = type === TransactionType.INCOME;
    const isExpenseOnly = type === TransactionType.EXPENSE;
    const skip = (page - 1) * limit;
    const receivedAmountExpression = {
      $switch: {
        branches: [
          {
            case: { $eq: ["$status", PaymentStatus.PAID] },
            then: {
              $max: [
                { $ifNull: ["$amountPaid", 0] },
                { $ifNull: ["$amount", 0] },
              ],
            },
          },
          {
            case: { $eq: ["$status", PaymentStatus.PARTIAL] },
            then: { $ifNull: ["$amountPaid", 0] },
          },
          {
            case: {
              $and: [
                { $eq: ["$status", PaymentStatus.REFUNDED] },
                { $gt: [{ $size: "$_completedRefund" }, 0] },
              ],
            },
            then: {
              $cond: [
                { $gt: [{ $ifNull: ["$amountPaid", 0] }, 0] },
                { $ifNull: ["$amountPaid", 0] },
                { $ifNull: ["$amount", 0] },
              ],
            },
          },
        ],
        default: 0,
      },
    };

    // Tenant-scoped views should never expose global property expenses.
    if (
      isExpenseOnly &&
      (params.tenantId || sourceType === "payment")
    ) {
      return {
        transactions: [],
        summary: {
          totalIncome: 0,
          totalExpenses: 0,
          netAmount: 0,
          outstanding: 0,
          transactionCount: 0,
        },
        pagination: {
          page,
          limit,
          total: 0,
          totalPages: 0,
        },
      };
    }

    // Build the unified aggregation pipeline using $unionWith
    const pipeline: any[] = [];

    // Start with payments (unless expense-only)
    if (!isExpenseOnly) {
      pipeline.push(
        { $match: this.buildPaymentMatch(params) },
        {
          $lookup: {
            from: "users",
            localField: "tenantId",
            foreignField: "_id",
            as: "_tenant",
            pipeline: [{ $project: { firstName: 1, lastName: 1, email: 1 } }],
          },
        },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "_property",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        {
          $lookup: {
            from: "paymentrefunds",
            let: { paymentId: "$_id" },
            as: "_completedRefund",
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$paymentId", "$$paymentId"] },
                      { $eq: ["$status", "succeeded"] },
                    ],
                  },
                },
              },
              { $limit: 1 },
            ],
          },
        },
        {
          $lookup: {
            from: "invoices",
            let: {
              primaryInvoiceId: "$invoiceId",
              allocationInvoiceIds: {
                $map: {
                  input: { $ifNull: ["$allocations", []] },
                  as: "allocation",
                  in: "$$allocation.invoiceId",
                },
              },
            },
            as: "_paymentInvoices",
            pipeline: [
              {
                $match: {
                  deletedAt: null,
                  $expr: {
                    $or: [
                      { $eq: ["$_id", "$$primaryInvoiceId"] },
                      { $in: ["$_id", "$$allocationInvoiceIds"] },
                    ],
                  },
                },
              },
              { $project: { category: 1, invoiceNumber: 1 } },
            ],
          },
        },
        {
          $project: {
            _txDate: bankOnly
              ? { $ifNull: ["$paidDate", "$createdAt"] }
              : {
                  $ifNull: [
                    "$paidDate",
                    { $ifNull: ["$dueDate", "$createdAt"] },
                  ],
                },
            _txType: "income",
            _txCategory: {
              $let: {
                vars: {
                  invoiceCategories: {
                    $setUnion: [
                      {
                        $map: {
                          input: "$_paymentInvoices",
                          as: "invoice",
                          in: "$$invoice.category",
                        },
                      },
                      [],
                    ],
                  },
                },
                in: {
                  $switch: {
                    branches: [
                      {
                        case: { $eq: [{ $size: "$$invoiceCategories" }, 1] },
                        then: { $arrayElemAt: ["$$invoiceCategories", 0] },
                      },
                      {
                        case: { $gt: [{ $size: "$$invoiceCategories" }, 1] },
                        then: MIXED_TRANSACTION_CATEGORY,
                      },
                    ],
                    default: { $ifNull: ["$type", PaymentType.OTHER] },
                  },
                },
              },
            },
            _txDescription: { $ifNull: ["$description", "$type"] },
            _txReference: {
              $ifNull: [
                "$stripePaymentIntentId",
                {
                  $ifNull: [
                    "$paypalCaptureId",
                    {
                      $ifNull: [
                        "$paypalOrderId",
                        {
                          $ifNull: [
                            "$razorpayPaymentId",
                            {
                              $ifNull: [
                                "$razorpayOrderId",
                                {
                                  $ifNull: [
                                    "$paystackReference",
                                    {
                                      $ifNull: [
                                        {
                                          $arrayElemAt: [
                                            "$paymentHistory.transactionId",
                                            -1,
                                          ],
                                        },
                                        {
                                          $ifNull: [
                                            {
                                              $arrayElemAt: [
                                                "$_paymentInvoices.invoiceNumber",
                                                0,
                                              ],
                                            },
                                            {
                                              $concat: [
                                                "PAY-",
                                                {
                                                  $substr: [
                                                    { $toString: "$_id" },
                                                    18,
                                                    6,
                                                  ],
                                                },
                                              ],
                                            },
                                          ],
                                        },
                                      ],
                                    },
                                  ],
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            // Rows and summary share the same cash expression. Pending/failed
            // attempts therefore show zero received; partials show amountPaid.
            _txAmount: receivedAmountExpression,
            // A completed refund does not erase the historical receipt: the
            // Payment is the gross inflow and PaymentRefund is its outflow.
            _txReceived: receivedAmountExpression,
            _txStatus: "$status",
            _txSourceType: "payment",
            _txSourceId: { $toString: "$_id" },
            _txId: {
              $concat: ["payment:", { $toString: "$_id" }],
            },
            _tenant: { $arrayElemAt: ["$_tenant", 0] },
            _property: { $arrayElemAt: ["$_property", 0] },
          },
        },
      );
      if (bankOnly) {
        // Exclude legacy book-only REFUNDED records. They have no auditable
        // PaymentRefund movement and therefore must not be invented as cash.
        pipeline.push({ $match: { _txAmount: { $gt: 0 } } });
      }
    }

    // Union with invoices (unless expense-only)
    if (!isExpenseOnly && !bankOnly && sourceType !== "payment") {
      const invoiceStages = [
        { $match: this.buildInvoiceMatch(params) },
        {
          $lookup: {
            from: "users",
            localField: "tenantId",
            foreignField: "_id",
            as: "_tenant",
            pipeline: [{ $project: { firstName: 1, lastName: 1, email: 1 } }],
          },
        },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "_property",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        {
          $project: {
            _txDate: { $ifNull: ["$issueDate", "$createdAt"] },
            _txType: "income",
            _txCategory: {
              $ifNull: [
                "$category",
                { $ifNull: [{ $arrayElemAt: ["$lineItems.type", 0] }, "other"] },
              ],
            },
            _txDescription: {
              $concat: [
                "Invoice ",
                {
                  $ifNull: [
                    "$invoiceNumber",
                    {
                      $concat: [
                        "INV-",
                        { $substr: [{ $toString: "$_id" }, 18, 6] },
                      ],
                    },
                  ],
                },
              ],
            },
            _txReference: {
              $ifNull: [
                "$invoiceNumber",
                {
                  $concat: [
                    "INV-",
                    { $substr: [{ $toString: "$_id" }, 18, 6] },
                  ],
                },
              ],
            },
            _txAmount: { $ifNull: ["$totalAmount", 0] },
            // Invoices are charges: the receipt Payment carries the income,
            // so an invoice row never contributes received money (that would
            // double-count a paid invoice plus its linked payment).
            _txReceived: { $literal: 0 },
            _txBalance: {
              $ifNull: ["$balanceRemaining", { $ifNull: ["$totalAmount", 0] }],
            },
            _txStatus: "$status",
            _txSourceType: "invoice",
            _txSourceId: { $toString: "$_id" },
            _txId: {
              $concat: ["invoice:", { $toString: "$_id" }],
            },
            _tenant: { $arrayElemAt: ["$_tenant", 0] },
            _property: { $arrayElemAt: ["$_property", 0] },
          },
        },
      ];

      if (pipeline.length > 0) {
        pipeline.push({
          $unionWith: { coll: "invoices", pipeline: invoiceStages },
        });
      }
    }

    // Union with completed refunds. The original Payment remains the gross
    // inflow and this immutable record is the corresponding cash outflow.
    if (!isIncomeOnly && !isExpenseOnly) {
      const refundStages = [
        { $match: this.buildRefundMatch(params) },
        {
          $lookup: {
            from: "users",
            localField: "tenantId",
            foreignField: "_id",
            as: "_tenant",
            pipeline: [{ $project: { firstName: 1, lastName: 1, email: 1 } }],
          },
        },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "_property",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        {
          $project: {
            _txDate: { $ifNull: ["$completedAt", "$updatedAt"] },
            _txType: "credit",
            _txCategory: "refund",
            _txDescription: {
              $concat: [
                {
                  $cond: [
                    { $eq: ["$kind", "security_deposit_return"] },
                    "Security Deposit Return · ",
                    "Payment Refund · ",
                  ],
                },
                { $ifNull: ["$reason", "Refund"] },
              ],
            },
            _txReference: {
              $ifNull: [
                "$providerRefundId",
                {
                  $concat: [
                    "REF-",
                    { $substr: [{ $toString: "$_id" }, 18, 6] },
                  ],
                },
              ],
            },
            _txAmount: { $ifNull: ["$amount", 0] },
            _txReceived: { $literal: 0 },
            _txStatus: "$status",
            _txSourceType: "refund",
            _txSourceId: { $toString: "$paymentId" },
            _txId: {
              $concat: ["refund:", { $toString: "$_id" }],
            },
            _tenant: { $arrayElemAt: ["$_tenant", 0] },
            _property: { $arrayElemAt: ["$_property", 0] },
          },
        },
      ];

      if (pipeline.length > 0) {
        pipeline.push({
          $unionWith: { coll: "paymentrefunds", pipeline: refundStages },
        });
      }
    }

    // Union with expenses (unless income-only, or tenant filter)
    if (!isIncomeOnly && !params.tenantId && sourceType !== "payment") {
      const expenseStages = [
        { $match: this.buildExpenseMatch(params) },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "_property",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        {
          $project: {
            _txDate: { $ifNull: ["$date", "$createdAt"] },
            _txType: "expense",
            _txCategory: { $ifNull: ["$category", "other"] },
            _txDescription: { $ifNull: ["$description", "Expense"] },
            _txReference: {
              $ifNull: [
                "$expenseNumber",
                {
                  $concat: [
                    "EXP-",
                    { $substr: [{ $toString: "$_id" }, 18, 6] },
                  ],
                },
              ],
            },
            _txAmount: { $ifNull: ["$amount", 0] },
            _txStatus: "$status",
            _txSourceType: "expense",
            _txSourceId: { $toString: "$_id" },
            _txId: {
              $concat: ["expense:", { $toString: "$_id" }],
            },
            _tenant: null,
            _property: { $arrayElemAt: ["$_property", 0] },
          },
        },
      ];

      if (pipeline.length > 0) {
        pipeline.push({
          $unionWith: { coll: "expenses", pipeline: expenseStages },
        });
      }
    }

    // If expense-only, start from expenses collection instead
    if (isExpenseOnly) {
      pipeline.length = 0;
      pipeline.push(
        { $match: this.buildExpenseMatch(params) },
        {
          $lookup: {
            from: "properties",
            localField: "propertyId",
            foreignField: "_id",
            as: "_property",
            pipeline: [{ $project: { name: 1 } }],
          },
        },
        {
          $project: {
            _txDate: { $ifNull: ["$date", "$createdAt"] },
            _txType: "expense",
            _txCategory: { $ifNull: ["$category", "other"] },
            _txDescription: { $ifNull: ["$description", "Expense"] },
            _txReference: {
              $ifNull: [
                "$expenseNumber",
                {
                  $concat: [
                    "EXP-",
                    { $substr: [{ $toString: "$_id" }, 18, 6] },
                  ],
                },
              ],
            },
            _txAmount: { $ifNull: ["$amount", 0] },
            _txStatus: "$status",
            _txSourceType: "expense",
            _txSourceId: { $toString: "$_id" },
            _txId: {
              $concat: ["expense:", { $toString: "$_id" }],
            },
            _tenant: null,
            _property: { $arrayElemAt: ["$_property", 0] },
          },
        },
      );
    }

    // Apply text search filter
    if (search) {
      const searchRegex = new RegExp(escapeTransactionSearch(search), "i");
      pipeline.push({
        $match: {
          $or: [
            { _txDescription: searchRegex },
            { _txReference: searchRegex },
            { _txCategory: searchRegex },
            { "_tenant.firstName": searchRegex },
            { "_tenant.lastName": searchRegex },
            { "_tenant.email": searchRegex },
            { "_property.name": searchRegex },
          ],
        },
      });
    }

    // Apply category filter
    if (category) {
      pipeline.push({ $match: { _txCategory: category } });
    }

    // Apply type filter
    if (type) {
      pipeline.push({ $match: { _txType: type } });
    }

    // Use $facet to get paginated data + summary + total count in one query
    const transactionSort = buildTransactionSort(
      sortBy === "amount" ? "amount" : "date",
      sortOrder,
    );

    // Income is money received: the sum of _txReceived, which is non-zero
    // only on paid/partial payment rows. Invoice rows never add income —
    // counting a paid invoice AND its linked receipt would double the figure.
    const incomeSummaryAccumulator = {
      $sum: { $ifNull: ["$_txReceived", 0] },
    };

    const expenseSummaryCondition = bankOnly
      ? {
          $in: ["$_txSourceType", ["expense", "refund"]],
        }
      : {
          $or: [
            {
              $and: [
                { $eq: ["$_txSourceType", "expense"] },
                { $eq: ["$_txStatus", ExpenseStatus.PAID] },
              ],
            },
            { $eq: ["$_txSourceType", "refund"] },
          ],
        };

    // Outstanding is money owed: open invoice balances (the invoice is the
    // charge document — pending Payment rows are in-flight gateway attempts,
    // not receivables) plus unpaid approved expenses.
    const outstandingSummaryAccumulator = bankOnly
      ? { $sum: 0 }
      : {
          $sum: {
            $switch: {
              branches: [
                {
                  case: {
                    $and: [
                      { $eq: ["$_txSourceType", "invoice"] },
                      {
                        $in: [
                          "$_txStatus",
                          [
                            InvoiceStatus.ISSUED,
                            InvoiceStatus.OVERDUE,
                            InvoiceStatus.PARTIAL,
                          ],
                        ],
                      },
                    ],
                  },
                  then: { $ifNull: ["$_txBalance", 0] },
                },
                {
                  case: {
                    $and: [
                      { $eq: ["$_txSourceType", "expense"] },
                      {
                        $in: [
                          "$_txStatus",
                          [ExpenseStatus.PENDING, ExpenseStatus.APPROVED],
                        ],
                      },
                    ],
                  },
                  then: "$_txAmount",
                },
              ],
              default: 0,
            },
          },
        };

    pipeline.push({
      $facet: {
        transactions: [
          { $sort: transactionSort },
          { $skip: skip },
          { $limit: limit },
        ],
        summary: [
          {
            $group: {
              _id: null,
              totalIncome: incomeSummaryAccumulator,
              totalExpenses: {
                $sum: {
                  $cond: [expenseSummaryCondition, "$_txAmount", 0],
                },
              },
              outstanding: outstandingSummaryAccumulator,
              transactionCount: { $sum: 1 },
            },
          },
        ],
      },
    });

    // Execute aggregation - starts from payments collection (or expenses if expense-only)
    const startModel = isExpenseOnly
      ? (await import("@/models")).Expense
      : Payment;
    const [result] = await startModel.aggregate(pipeline);

    const transactions: IUnifiedTransaction[] = (
      result?.transactions || []
    ).map((t: any) => ({
      id: t._txId || `${t._txSourceType}:${t._txSourceId}`,
      date: t._txDate,
      type: t._txType,
      category: t._txCategory,
      description:
        t._txDescription || getPaymentDescription({ type: t._txCategory }),
      reference: t._txReference,
      amount: transactionMoney(t._txAmount),
      status: t._txStatus,
      sourceType: t._txSourceType,
      sourceId: t._txSourceId,
      tenantId: t._tenant
        ? {
            _id: t._tenant._id?.toString(),
            firstName: t._tenant.firstName || "",
            lastName: t._tenant.lastName || "",
            email: t._tenant.email,
          }
        : undefined,
      propertyId: t._property
        ? {
            _id: t._property._id?.toString(),
            name: t._property.name || "",
          }
        : undefined,
    }));

    const summaryData = result?.summary?.[0];
    const total = summaryData?.transactionCount || 0;
    const totalIncome = transactionMoney(summaryData?.totalIncome);
    const totalExpenses = transactionMoney(summaryData?.totalExpenses);
    const summary: ITransactionSummary = {
      totalIncome,
      totalExpenses,
      netAmount: transactionMoney(totalIncome - totalExpenses),
      outstanding: transactionMoney(summaryData?.outstanding),
      transactionCount: total,
    };

    return {
      transactions,
      summary,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Get transactions for a specific tenant
   */
  async getTenantTransactions(
    tenantId: string,
    params: Omit<TransactionQueryParams, "tenantId">,
  ): Promise<TransactionListResult> {
    return this.getUnifiedTransactions({
      ...params,
      tenantId,
    });
  }
}

// Export singleton instance
export const transactionService = new TransactionService();
