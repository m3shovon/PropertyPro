/**
 * PropertyPro - Payment Processing API (DEPRECATED)
 *
 * This endpoint previously ran a MOCK payment processor (random success),
 * wrote to the payments collection with the raw driver — bypassing all Payment
 * model validation, hooks and sync — used the wrong field name (`paidAmount`
 * instead of `amountPaid`), never applied the payment to its invoice, and had
 * no authentication. It is unused by the client (real payments go through the
 * gateway flows and the authorized payment-recording workflow), so the POST is disabled to
 * remove the data-integrity/security hazard. The GET is retained as a safe,
 * model-based status read.
 */

import { NextRequest, NextResponse } from "next/server";
import { Payment } from "@/models";
import { PaymentStatus } from "@/types";
import { Types } from "mongoose";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  withPermissionAndDB,
} from "@/lib/api-utils";

export async function POST() {
  return NextResponse.json(
    {
      error:
        "This payment-processing endpoint is deprecated. Use the invoice gateway flows or the authorized payment-recording workflow.",
    },
    { status: 410 }
  );
}

// GET - retrieve a payment's processing status via the Payment model
// Staff (payment_processing/financial_management) can read any payment;
// tenants (payment_history) only their own.
export const GET = withPermissionAndDB([
  "payment_processing",
  "financial_management",
  "payment_history",
])(
  async (
    user: AuthenticatedAccessUser,
    _request: NextRequest,
    {
      params,
      tenantIdentityIds,
    }: { params: Promise<{ id: string }>; tenantIdentityIds?: Types.ObjectId[] }
  ) => {
    try {
      const { id: paymentId } = await params;

      if (!Types.ObjectId.isValid(paymentId)) {
        return NextResponse.json(
          { error: "Invalid payment ID" },
          { status: 400 }
        );
      }

      const payment = await Payment.findById(paymentId).lean();
      if (!payment) {
        return NextResponse.json(
          { error: "Payment not found" },
          { status: 404 }
        );
      }

      if (
        user.isTenant &&
        !tenantIdentityIds?.some(
          (id) => id.toString() === payment.tenantId?.toString()
        )
      ) {
        return createErrorResponse("Access denied", 403);
      }

      return NextResponse.json({
        success: true,
        data: {
          payment,
          canProcess: payment.status !== PaymentStatus.PAID,
        },
      });
    } catch (error) {
      console.error("Error retrieving payment status:", error);
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  }
);
