import { Types } from "mongoose";
import Invoice from "@/models/Invoice";
import { InvoiceType, PaymentStatus, PaymentType } from "@/types";

export const RECEIVED_REVENUE_PAYMENT_STATUSES = [
  PaymentStatus.PAID,
  PaymentStatus.PARTIAL,
];

/**
 * Invoice ids are needed because invoice-first deposit receipts use PaymentType
 * INVOICE. Filtering only PaymentType.SECURITY_DEPOSIT would count those held
 * liabilities as revenue.
 *
 * This is an EXCLUSION set, so it must not be narrowed by lifecycle state.
 * Whether an invoice is a security deposit is a property of what it charges
 * for, not of whether the row is still live: a soft-deleted or cancelled
 * deposit invoice is still a deposit invoice. Filtering those out used to drop
 * them from the exclusion set, so any receipt still allocated to one stopped
 * being recognised as a held liability and started counting as earned revenue —
 * a deposit silently becoming income across the dashboard, the financial
 * report, and revenueService. Erring wide is safe in one direction only, and
 * this is that direction: a wider set can never turn revenue INTO a deposit.
 */
export async function getSecurityDepositInvoiceIds(
  propertyId?: string,
): Promise<Types.ObjectId[]> {
  const match: Record<string, unknown> = {
    category: InvoiceType.SECURITY_DEPOSIT,
  };
  if (propertyId) match.propertyId = new Types.ObjectId(propertyId);
  return Invoice.distinct("_id", match) as Promise<Types.ObjectId[]>;
}

/** Money received on a Payment, including the legacy PAID fallback. */
export const RECEIVED_PAYMENT_AMOUNT_EXPRESSION = {
  $cond: [
    { $eq: ["$status", PaymentStatus.PAID] },
    {
      $cond: [
        { $gt: [{ $ifNull: ["$amountPaid", 0] }, 0] },
        { $ifNull: ["$amountPaid", 0] },
        { $ifNull: ["$amount", 0] },
      ],
    },
    { $ifNull: ["$amountPaid", 0] },
  ],
};

/**
 * Revenue portion of a received payment.
 *
 * Allocated receipts earn only the amount allocated to non-deposit invoices.
 * Legacy/unallocated receipts fall back to amountPaid, except explicit deposit
 * payments and receipts whose primary invoice is a deposit invoice.
 */
export function revenueReceivedAmountExpression(
  securityDepositInvoiceIds: Types.ObjectId[],
) {
  return {
    $cond: [
      {
        $gt: [{ $size: { $ifNull: ["$allocations", []] } }, 0],
      },
      {
        $reduce: {
          input: { $ifNull: ["$allocations", []] },
          initialValue: 0,
          in: {
            $cond: [
              {
                $in: ["$$this.invoiceId", securityDepositInvoiceIds],
              },
              "$$value",
              {
                $add: ["$$value", { $ifNull: ["$$this.amount", 0] }],
              },
            ],
          },
        },
      },
      {
        $cond: [
          {
            $or: [
              { $eq: ["$type", PaymentType.SECURITY_DEPOSIT] },
              { $in: ["$invoiceId", securityDepositInvoiceIds] },
            ],
          },
          0,
          RECEIVED_PAYMENT_AMOUNT_EXPRESSION,
        ],
      },
    ],
  };
}

export function financeMoney(value: unknown): number {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric * 100) / 100 : 0;
}

/** Pure mirror of the aggregation policy, used for regression tests. */
export function revenueReceiptAmount(input: {
  status: PaymentStatus;
  type?: PaymentType;
  amount?: number;
  amountPaid?: number;
  invoiceId?: string;
  allocations?: Array<{ invoiceId?: string; amount?: number }>;
  securityDepositInvoiceIds: string[];
}): number {
  if (!RECEIVED_REVENUE_PAYMENT_STATUSES.includes(input.status)) return 0;
  const depositInvoices = new Set(input.securityDepositInvoiceIds);
  if ((input.allocations?.length ?? 0) > 0) {
    return financeMoney(
      input.allocations!.reduce(
        (sum, allocation) =>
          allocation.invoiceId && depositInvoices.has(allocation.invoiceId)
            ? sum
            : sum + financeMoney(allocation.amount),
        0,
      ),
    );
  }
  if (
    input.type === PaymentType.SECURITY_DEPOSIT ||
    (input.invoiceId && depositInvoices.has(input.invoiceId))
  ) {
    return 0;
  }
  return input.status === PaymentStatus.PAID
    ? financeMoney(input.amountPaid) > 0
      ? financeMoney(input.amountPaid)
      : financeMoney(input.amount)
    : financeMoney(input.amountPaid);
}
