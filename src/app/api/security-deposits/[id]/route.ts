/**
 * PropertyPro - Security Deposit Detail API
 * Individual deposit operations: get, update, deductions, refund
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { SecurityDeposit, Payment, Invoice } from "@/models";
import {
  SecurityDepositStatus,
  DeductionCategory,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
} from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import { Types } from "mongoose";
import { financeDAL } from "@/lib/dal";
import { paymentInvoiceLinkingService } from "@/lib/services/payment-invoice-linking.service";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";
import {
  PaymentRefundError,
  paymentRefundService,
} from "@/lib/services/payment-refund.service";
import {
  depositMoney,
  securityDepositAvailableRefund,
} from "@/lib/security-deposits/accounting";

/**
 * A deposit transition may reference the Payment that moved the money. The
 * reference is only stored after verifying it exists and belongs to the same
 * tenant/lease — an unvalidated id silently disconnects the deposit from real
 * money movement.
 */
async function validateDepositPaymentRef(
  paymentId: unknown,
  deposit: {
    tenantId: unknown;
    leaseId: unknown;
    propertyId?: unknown;
    invoiceId?: unknown;
    amount?: number;
  },
  options: { requireMoney: boolean },
): Promise<string | null> {
  if (typeof paymentId !== "string" || !isValidObjectId(paymentId)) {
    return "paymentId must be a valid payment id";
  }
  const payment = await Payment.findOne({ _id: paymentId, deletedAt: null })
    .select(
      "tenantId propertyId leaseId invoiceId status type amount amountPaid",
    )
    .lean();
  if (!payment) {
    return "Referenced payment was not found";
  }
  if (String(payment.tenantId) !== String(deposit.tenantId)) {
    return "Referenced payment belongs to a different tenant";
  }
  if (
    deposit.propertyId &&
    String(payment.propertyId) !== String(deposit.propertyId)
  ) {
    return "Referenced payment belongs to a different property";
  }
  if (
    payment.leaseId &&
    deposit.leaseId &&
    String(payment.leaseId) !== String(deposit.leaseId)
  ) {
    return "Referenced payment belongs to a different lease";
  }
  if (
    options.requireMoney &&
    ![PaymentStatus.PAID, PaymentStatus.PARTIAL].includes(payment.status)
  ) {
    return "Referenced payment has no received money";
  }
  if (
    options.requireMoney &&
    payment.type !== PaymentType.SECURITY_DEPOSIT &&
    String(payment.invoiceId || "") !== String(deposit.invoiceId || "")
  ) {
    return "Referenced payment is not a security deposit receipt";
  }
  const receivedAmount =
    payment.status === PaymentStatus.PAID
      ? Math.max(payment.amountPaid || 0, payment.amount || 0)
      : payment.amountPaid || 0;
  if (
    options.requireMoney &&
    deposit.amount !== undefined &&
    receivedAmount < deposit.amount
  ) {
    return "Referenced payment does not cover the deposit amount";
  }
  return null;
}

async function collectDepositWithPayment(
  id: string,
  body: Record<string, any>,
): Promise<void> {
  const deposit = await SecurityDeposit.findOne({ _id: id, deletedAt: null });
  if (!deposit) {
    throw Object.assign(new Error("Security deposit not found"), {
      statusCode: 404,
    });
  }
  if (
    ![
      SecurityDepositStatus.PENDING,
      SecurityDepositStatus.PARTIALLY_COLLECTED,
    ].includes(deposit.status)
  ) {
    throw Object.assign(
      new Error("Deposit can only be collected while pending"),
      { statusCode: 409 },
    );
  }
  if (!deposit.invoiceId) {
    throw Object.assign(
      new Error(
        "This legacy deposit is not linked to a canonical invoice; reconcile it before collecting money",
      ),
      { statusCode: 409 },
    );
  }

  const collectedDate = body.collectedDate
    ? new Date(body.collectedDate)
    : new Date();
  if (Number.isNaN(collectedDate.getTime())) {
    throw Object.assign(new Error("Invalid collection date"), {
      statusCode: 400,
    });
  }
  const invoice = await Invoice.findOne({
    _id: deposit.invoiceId,
    deletedAt: null,
    status: { $ne: "cancelled" },
  }).lean();
  if (!invoice) {
    throw Object.assign(new Error("Canonical deposit invoice was not found"), {
      statusCode: 409,
    });
  }
  const amountToCollect = depositMoney(invoice.balanceRemaining);
  if (amountToCollect <= 0) {
    await securityDepositAccountingService.syncFromInvoice(String(invoice._id));
    return;
  }

  const claimId = new Types.ObjectId();
  const claimed = await SecurityDeposit.updateOne(
    {
      _id: deposit._id,
      status: deposit.status,
      deletedAt: null,
      collectionClaimId: { $exists: false },
    },
    { $set: { collectionClaimId: claimId } },
  );
  if (claimed.modifiedCount !== 1) {
    throw Object.assign(
      new Error("Deposit collection is already being processed"),
      { statusCode: 409 },
    );
  }

  try {
    let paymentId: string;
    if (body.paymentId) {
      const refError = await validateDepositPaymentRef(
        body.paymentId,
        deposit,
        {
          requireMoney: true,
        },
      );
      if (refError) {
        throw Object.assign(new Error(refError), { statusCode: 400 });
      }
      const allocation = await financeDAL.allocatePayment({
        paymentId: body.paymentId,
        invoiceId: String(invoice._id),
        paymentAmount: amountToCollect,
      });
      paymentId = allocation.paymentId;
    } else {
      if (!Object.values(PaymentMethod).includes(body.paymentMethod)) {
        throw Object.assign(
          new Error("A valid payment method is required to collect a deposit"),
          { statusCode: 400 },
        );
      }
      const recorded = await paymentInvoiceLinkingService.recordManualPayment({
        tenantId: String(deposit.tenantId),
        leaseId: String(deposit.leaseId),
        amount: amountToCollect,
        paymentMethod: body.paymentMethod,
        paymentDate: collectedDate,
        notes: body.notes || "Security deposit collected",
        specificInvoiceId: String(invoice._id),
      });
      if (!recorded.success) {
        throw Object.assign(
          new Error(`Deposit collection failed: ${recorded.errors.join(", ")}`),
          { statusCode: 409 },
        );
      }
      paymentId = recorded.paymentId;
    }

    await securityDepositAccountingService.syncFromInvoice(
      String(invoice._id),
      paymentId,
    );
  } finally {
    await SecurityDeposit.updateOne(
      { _id: deposit._id, collectionClaimId: claimId },
      { $unset: { collectionClaimId: 1 } },
    ).catch(() => undefined);
  }
}

// ============================================================================
// GET /api/security-deposits/[id] - Get deposit details
// ============================================================================
export const GET = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
  context: any,
) => {
  try {
    const { id } = await context.params;

    const deposit = await SecurityDeposit.findOne({
      _id: id,
      deletedAt: null,
    })
      .populate("tenantId", "firstName lastName email phone")
      .populate("propertyId", "name address")
      .populate("leaseId", "startDate endDate status terms")
      .populate(
        "invoiceId",
        "invoiceNumber status totalAmount amountPaid balanceRemaining",
      )
      .populate("collectedPaymentId", "amount paidDate paymentMethod")
      .populate(
        "refundId",
        "amount provider status providerRefundId completedAt",
      );

    if (!deposit) {
      return createErrorResponse("Security deposit not found", 404);
    }

    // Tenant can only view their own
    if (user.isTenant && deposit.tenantId._id.toString() !== user.id) {
      return createErrorResponse("Access denied", 403);
    }

    return createSuccessResponse(deposit);
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// PUT /api/security-deposits/[id] - Update deposit (status, notes, deductions)
// ============================================================================
export const PUT = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
  context: any,
) => {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const { action } = body;

    const deposit = await SecurityDeposit.findOne({
      _id: id,
      deletedAt: null,
    });
    if (!deposit) {
      return createErrorResponse("Security deposit not found", 404);
    }

    switch (action) {
      case "collect": {
        await collectDepositWithPayment(id, body);
        break;
      }

      case "add-deduction": {
        if (deposit.status !== SecurityDepositStatus.COLLECTED) {
          return createErrorResponse(
            "Deductions can only be added to collected deposits",
            400,
          );
        }
        const { category, description, amount, photos } = body;
        const deductionAmount = depositMoney(amount);
        if (
          !category ||
          typeof description !== "string" ||
          description.trim().length < 3 ||
          deductionAmount <= 0 ||
          !Object.values(DeductionCategory).includes(category)
        ) {
          return createErrorResponse(
            "Valid category, description, and amount are required",
            400,
          );
        }
        const totalDeductions =
          deposit.deductions.reduce(
            (sum: number, d: any) => sum + d.amount,
            0,
          ) + deductionAmount;
        if (totalDeductions > deposit.collectedAmount) {
          return createErrorResponse(
            "Total deductions cannot exceed collected deposit cash",
            400,
          );
        }
        deposit.deductions.push({
          category,
          description: description.trim(),
          amount: deductionAmount,
          photos: photos || [],
          createdAt: new Date(),
        });
        await deposit.save();
        break;
      }

      case "remove-deduction": {
        if (deposit.status !== SecurityDepositStatus.COLLECTED) {
          return createErrorResponse(
            "Deductions can only be changed before the deposit is settled",
            409,
          );
        }
        const { deductionId } = body;
        if (!deductionId) {
          return createErrorResponse("Deduction ID is required", 400);
        }
        const beforeCount = deposit.deductions.length;
        deposit.deductions = deposit.deductions.filter(
          (d: any) => d._id.toString() !== deductionId,
        );
        if (deposit.deductions.length === beforeCount) {
          return createErrorResponse("Deduction not found", 404);
        }
        await deposit.save();
        break;
      }

      case "refund": {
        if (deposit.status !== SecurityDepositStatus.COLLECTED) {
          return createErrorResponse(
            "Only collected deposits can be refunded",
            400,
          );
        }
        const { refundMethod, refundNotes, externalReference } = body;
        if (
          !["bank_transfer", "check", "original_method"].includes(refundMethod)
        ) {
          return createErrorResponse("Valid refund method is required", 400);
        }
        if (typeof refundNotes !== "string" || refundNotes.trim().length < 3) {
          return createErrorResponse(
            "A refund reason of at least 3 characters is required",
            400,
          );
        }

        const totalDeductions = depositMoney(
          deposit.deductions.reduce(
            (sum: number, item: { amount: number }) => sum + item.amount,
            0,
          ),
        );
        const available = securityDepositAvailableRefund({
          collectedAmount: deposit.collectedAmount,
          totalDeductions,
          refundAmount: deposit.refundAmount,
        });
        if (available <= 0) {
          await securityDepositAccountingService.finalizeForfeiture(
            String(deposit._id),
            refundNotes.trim(),
          );
          break;
        }

        const result = await paymentRefundService.initiateSecurityDepositReturn(
          {
            securityDepositId: String(deposit._id),
            initiatedBy: user.id,
            reason: refundNotes.trim(),
            refundMethod,
            externalReference:
              typeof externalReference === "string"
                ? externalReference
                : undefined,
            confirmExternalRefund: body.confirmExternalRefund === true,
          },
        );
        const updatedDeposit = await SecurityDeposit.findById(id)
          .populate("tenantId", "firstName lastName email")
          .populate("propertyId", "name")
          .populate(
            "invoiceId",
            "invoiceNumber status totalAmount amountPaid balanceRemaining",
          )
          .populate(
            "refundId",
            "amount provider status providerRefundId completedAt",
          )
          .lean();
        return createSuccessResponse(
          {
            deposit: updatedDeposit,
            refund: result.refund,
            completed: result.completed,
          },
          result.message,
          result.completed ? 200 : 202,
        );
      }

      case "update-notes": {
        if (body.notes !== undefined) deposit.notes = body.notes;
        await deposit.save();
        break;
      }

      default:
        return createErrorResponse(
          "Invalid action. Use: collect, add-deduction, remove-deduction, refund, update-notes",
          400,
        );
    }

    const updated = await SecurityDeposit.findById(id)
      .populate("tenantId", "firstName lastName email")
      .populate("propertyId", "name")
      .lean();

    return createSuccessResponse(updated, `Deposit ${action} successful`);
  } catch (error) {
    if (error instanceof PaymentRefundError) {
      return createErrorResponse(error.message, error.statusCode);
    }
    const statusCode = (error as { statusCode?: number })?.statusCode;
    if (statusCode) {
      return createErrorResponse(
        error instanceof Error ? error.message : String(error),
        statusCode,
      );
    }
    return handleApiError(error);
  }
});

// ============================================================================
// DELETE /api/security-deposits/[id] - Soft delete deposit
// ============================================================================
export const DELETE = withPermissionAndDB("financial_management")(async (
  _user: any,
  _request: NextRequest,
  context: any,
) => {
  try {
    const { id } = await context.params;

    const deposit = await SecurityDeposit.findOne({
      _id: id,
      deletedAt: null,
    });
    if (!deposit) {
      return createErrorResponse("Security deposit not found", 404);
    }

    return createErrorResponse(
      "Security deposits are financial lifecycle records and cannot be deleted; cancel or reconcile the related charge instead",
      409,
    );
  } catch (error) {
    return handleApiError(error);
  }
});
