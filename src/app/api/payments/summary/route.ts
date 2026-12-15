/**
 * PropertyPro - Payment summary counters
 *
 * Stat cards for the payments pages, computed in the database over the SAME
 * filter the payment list uses (buildPaymentQuery).
 *
 * These pages used to fetch `/api/payments` (limit defaults to 12, clamped to
 * 100) and then do `payments.length` for "Total Transactions" and
 * `payments.reduce((s, p) => s + p.amount, 0)` for "Total Revenue". The revenue
 * figure on the analytics page was therefore the revenue of twelve payments.
 *
 * Accepts the same filters as the list: status, type, propertyId, tenantId,
 * paymentMethod, startDate, endDate — so the cards always describe exactly the
 * rows the table is showing.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Payment } from "@/models";
import { UserRole, PaymentStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withAccessAndDB,
} from "@/lib/api-utils";
import {
  buildPaymentQuery,
  EMPTY_PAYMENT_SUMMARY,
  OUTSTANDING_STATUSES,
  type PaymentSummary,
} from "@/lib/payment-query";

const PAYMENT_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "payment_processing",
    "financial_management",
    "financial_reports",
  ],
  match: "any" as const,
};

/** $sum 1 when `field` equals `value`. */
const countIf = (value: string) => ({
  $sum: { $cond: [{ $eq: ["$status", value] }, 1, 0] },
});

export const GET = withAccessAndDB(PAYMENT_READ_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);

      const query = buildPaymentQuery(
        {
          status: searchParams.get("status"),
          type: searchParams.get("type"),
          propertyId: searchParams.get("propertyId"),
          tenantId: searchParams.get("tenantId"),
          leaseId: searchParams.get("leaseId"),
          paymentMethod: searchParams.get("paymentMethod"),
          startDate: searchParams.get("startDate"),
          endDate: searchParams.get("endDate"),
        },
        { id: user.id, isTenant: user.isTenant }
      );

      const now = new Date();

      const [result] = await Payment.aggregate([
        { $match: query },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            paid: countIf(PaymentStatus.PAID),
            pending: countIf(PaymentStatus.PENDING),
            failed: countIf(PaymentStatus.FAILED),
            overdue: countIf(PaymentStatus.OVERDUE),
            partial: countIf(PaymentStatus.PARTIAL),

            // What was billed.
            totalAmount: { $sum: { $ifNull: ["$amount", 0] } },

            // What was actually received. `amount` is the charge, `amountPaid`
            // is the money — summing `amount` and calling it revenue overstates
            // collections by every unpaid invoice.
            collectedAmount: { $sum: { $ifNull: ["$amountPaid", 0] } },

            outstandingAmount: {
              $sum: {
                $cond: [
                  { $in: ["$status", OUTSTANDING_STATUSES] },
                  {
                    $subtract: [
                      { $ifNull: ["$amount", 0] },
                      { $ifNull: ["$amountPaid", 0] },
                    ],
                  },
                  0,
                ],
              },
            },

            // Unpaid AND past due. `now` is stamped once, outside the pipeline,
            // so every document is compared against the same instant.
            pastDueCount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $in: ["$status", OUTSTANDING_STATUSES] },
                      { $lt: ["$dueDate", now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            pastDueAmount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $in: ["$status", OUTSTANDING_STATUSES] },
                      { $lt: ["$dueDate", now] },
                    ],
                  },
                  {
                    $subtract: [
                      { $ifNull: ["$amount", 0] },
                      { $ifNull: ["$amountPaid", 0] },
                    ],
                  },
                  0,
                ],
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ]);

      const summary: PaymentSummary = {
        ...EMPTY_PAYMENT_SUMMARY,
        ...(result ?? {}),
        averageAmount:
          result?.total > 0 ? (result.totalAmount ?? 0) / result.total : 0,
      };

      return createSuccessResponse(summary, "Payment summary retrieved");
    } catch (error) {
      return handleApiError(error);
    }
  }
);
