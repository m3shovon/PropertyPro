/**
 * PropertyPro - Payments API Routes
 * CRUD operations for payment management
 */

import { NextRequest } from "next/server";
import { Payment, Property } from "@/models";
import { UserRole, PaymentStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  withAccessAndDB,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { buildPaymentQuery } from "@/lib/payment-query";
import { financeDAL } from "@/lib/dal";
import { stripePaymentService } from "@/lib/services/stripe-payment.service";

const PAYMENT_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: ["payment_processing", "financial_management", "financial_reports"],
  match: "any" as const,
};

// GET /api/payments - Get all payments with pagination and filtering
export const GET = withAccessAndDB(PAYMENT_READ_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const page = parseInt(searchParams.get("page") || "1");
      const limit = Math.min(parseInt(searchParams.get("limit") || "12"), 100);
      const status = searchParams.get("status");
      const type = searchParams.get("type");
      const propertyId = searchParams.get("propertyId");
      const tenantId = searchParams.get("tenantId");
      const startDate = searchParams.get("startDate");
      const endDate = searchParams.get("endDate");
      const search = (searchParams.get("search") || "").trim();
      const paymentMethod = searchParams.get("paymentMethod");

      // Shared with GET /api/payments/summary so the stat cards above a table
      // always count exactly the rows in it.
      const query = buildPaymentQuery(
        {
          status,
          type,
          propertyId,
          tenantId,
          leaseId: searchParams.get("leaseId"),
          paymentMethod,
          startDate,
          endDate,
        },
        { id: user.id, isTenant: user.isTenant }
      );

      const skip = (page - 1) * limit;
      let payments: any[] = [];
      let total = 0;

      if (search) {
        const pipeline: any[] = [
          { $match: query },
          {
            $lookup: {
              from: "users",
              localField: "tenantId",
              foreignField: "_id",
              as: "tenantId",
            },
          },
          { $unwind: { path: "$tenantId", preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: "properties",
              localField: "propertyId",
              foreignField: "_id",
              as: "propertyId",
            },
          },
          { $unwind: { path: "$propertyId", preserveNullAndEmptyArrays: true } },
          {
            $match: {
              $or: [
                { "tenantId.firstName": { $regex: search, $options: "i" } },
                { "tenantId.lastName": { $regex: search, $options: "i" } },
                { "tenantId.email": { $regex: search, $options: "i" } },
                { "propertyId.name": { $regex: search, $options: "i" } },
                { description: { $regex: search, $options: "i" } },
                { notes: { $regex: search, $options: "i" } },
              ],
            },
          },
          { $sort: { createdAt: -1 } },
          {
            $facet: {
              data: [{ $skip: skip }, { $limit: limit }],
              metadata: [{ $count: "total" }],
            },
          },
          { $unwind: { path: "$metadata", preserveNullAndEmptyArrays: true } },
          {
            $project: {
              payments: "$data",
              total: { $ifNull: ["$metadata.total", 0] },
            },
          },
        ];

        const agg = await Payment.aggregate(pipeline);
        payments = agg[0]?.payments || [];
        total = agg[0]?.total || 0;
      } else {
        const [docs, count] = await Promise.all([
          Payment.find(query)
            .populate("propertyId", "name address")
            .populate("tenantId", "firstName lastName email phone")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
          Payment.countDocuments(query),
        ]);
        payments = docs;
        total = count;
      }

      return createSuccessResponse(payments, "Payments retrieved successfully", {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// POST /api/payments - Create a new payment
export const POST = withPermissionAndDB([
  "payment_processing",
  "financial_management",
])(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      if (!body.tenantId || !body.propertyId || !body.amount || !body.type) {
        return createErrorResponse("Missing required fields", 400);
      }

      if (body.amount <= 0 || body.amount > 100000) {
        return createErrorResponse(
          "Amount must be between $0.01 and $100,000",
          400
        );
      }

      if (
        user.isManager &&
        !user.isAdmin &&
        !user.permissions.includes("financial_management")
      ) {
        const property = await Property.findById(body.propertyId);
        if (!property) {
          return createErrorResponse("Property not found", 404);
        }

        const isOwner = property.ownerId?.toString() === user.id;
        const isManager = property.managerId?.toString() === user.id;

        if (!isOwner && !isManager) {
          return createErrorResponse(
            "You can only create payments for properties you own or manage",
            403
          );
        }
      }

      // Invoice is the only charge document: this endpoint records money
      // RECEIVED (a receipt), never a future obligation. Future money owed is
      // billed by creating an invoice.
      //
      // A card payment captured client-side must be verified with Stripe
      // before any money is recorded — the client's claim alone is not proof.
      let verifiedGatewayAmount: number | undefined;
      if (body.stripePaymentIntentId) {
        const intent = await stripePaymentService.getPaymentIntent(
          body.stripePaymentIntentId
        );
        if (intent.status !== "succeeded") {
          return createErrorResponse(
            `Stripe payment is not settled (status: ${intent.status})`,
            409
          );
        }
        verifiedGatewayAmount = intent.amount;
        if (Math.abs(verifiedGatewayAmount - body.amount) > 0.01) {
          return createErrorResponse(
            "Stripe payment amount does not match the recorded amount",
            409
          );
        }
      }

      const paidDate = body.paidAt
        ? new Date(body.paidAt)
        : body.paidDate
          ? new Date(body.paidDate)
          : new Date();

      const payment = new Payment({
        tenantId: body.tenantId,
        propertyId: body.propertyId,
        unitId: body.unitId,
        leaseId: body.leaseId,
        invoiceId: body.invoiceId,
        amount: body.amount,
        amountPaid: verifiedGatewayAmount ?? body.amount,
        type: body.type,
        paymentMethod: body.paymentMethod,
        dueDate: body.dueDate ?? paidDate,
        paidDate,
        description: body.description,
        notes: body.notes,
        createdBy: user.id,
        status: PaymentStatus.PAID,
        ...(body.stripePaymentIntentId
          ? { stripePaymentIntentId: body.stripePaymentIntentId }
          : {}),
      });

      await payment.save();

      // Apply the received money to outstanding invoices. Money without an
      // open invoice (prepayment, legacy lease) is a valid receipt end state.
      try {
        await financeDAL.allocatePayment({
          paymentId: String(payment._id),
          tenantId: String(payment.tenantId),
          leaseId: payment.leaseId ? String(payment.leaseId) : undefined,
          invoiceId: payment.invoiceId ? String(payment.invoiceId) : undefined,
          paymentAmount: payment.amount,
        });
      } catch (allocationError) {
        const message =
          allocationError instanceof Error
            ? allocationError.message
            : String(allocationError);
        if (message !== "No outstanding invoices found for this payment") {
          // Gateway-captured money stays recorded even if allocation failed;
          // manual receipts are rolled back so books never show phantom money.
          if (!body.stripePaymentIntentId) {
            await Payment.updateOne(
              { _id: payment._id },
              {
                $set: {
                  status: PaymentStatus.FAILED,
                  notes:
                    `${payment.notes ?? ""} [reverted: invoice application failed]`.trim(),
                },
              }
            ).catch(() => undefined);
            return createErrorResponse(
              `Payment could not be applied to invoices: ${message}`,
              409
            );
          }
          console.error(
            `Recorded Stripe payment ${String(payment._id)} but allocation failed: ${message}`
          );
        }
      }

      const recorded = await Payment.findById(payment._id)
        .populate("propertyId", "name address")
        .populate("tenantId", "firstName lastName email phone");

      return createSuccessResponse(recorded, "Payment recorded successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// PUT /api/payments - Bulk update payments (RETIRED)
// This endpoint applied arbitrary client-supplied fields via $set, allowing
// payments to be flipped to paid/refunded without going through the finance
// DAL (no allocation, no invoice sync). No client uses it. Update payments
// individually via /api/payments/[id] or the payment-recording workflow.
export const PUT = withPermissionAndDB([
  "payment_processing",
  "financial_management",
])(async () =>
  createErrorResponse(
    "Bulk payment updates have been retired. Update payments individually via /api/payments/[id] or the authorized payment-recording workflow.",
    410
  )
);

// DELETE /api/payments - Bulk delete payments
export const DELETE = withPermissionAndDB(
  ["payment_delete", "bulk_operations"],
  { requireAllPermissions: true }
)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      const { searchParams } = new URL(request.url);
      const paymentIds = searchParams.get("ids")?.split(",");

      if (!paymentIds || paymentIds.length === 0) {
        return createErrorResponse("Payment IDs are required", 400);
      }

      // Never cancel payments that already carry money (paid/partial/refunded);
      // those must be reversed through the finance DAL so invoice allocations
      // stay consistent.
      const result = await Payment.updateMany(
        {
          _id: { $in: paymentIds },
          status: {
            $in: [
              PaymentStatus.PENDING,
              PaymentStatus.OVERDUE,
              PaymentStatus.FAILED,
              PaymentStatus.CANCELLED,
            ],
          },
        },
        {
          $set: {
            status: PaymentStatus.CANCELLED,
            deletedBy: user.id,
            deletedAt: new Date(),
          },
        }
      );

      return createSuccessResponse(
        {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
        },
        `${result.modifiedCount} payments deleted successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
