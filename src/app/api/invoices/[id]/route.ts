/**
 * PropertyPro - Individual Invoice API Routes
 * RESTful API endpoints for individual invoice management
 */

import { NextRequest } from "next/server";
import { Invoice, Lease, Payment } from "@/models";
import {
  InvoiceStatus,
  InvoiceType,
  PaymentMethod,
} from "@/types";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  AuthenticatedAccessUser,
} from "@/lib/api-utils";
import {
  computeEffectiveInvoiceStatus,
  getInvoiceUnitNumber,
} from "@/lib/invoice/invoice-shared";
import { Types } from "mongoose";
import { financeDAL } from "@/lib/dal";
import { paymentInvoiceLinkingService } from "@/lib/services/payment-invoice-linking.service";
import {
  formatInvoiceUpdateValidationError,
  invoiceUpdateSchema,
} from "@/lib/invoice/invoice-update-validation";

function serializeInvoiceForClient(invoice: any): Record<string, unknown> {
  const payload =
    invoice && typeof invoice.toObject === "function"
      ? (invoice.toObject() as Record<string, unknown>)
      : ({ ...(invoice || {}) } as Record<string, unknown>);
  const unitNumber = getInvoiceUnitNumber(payload);
  const property = payload.propertyId;

  if (property && typeof property === "object" && !Array.isArray(property)) {
    const { units: _units, ...propertySummary } = property as Record<
      string,
      unknown
    >;
    payload.propertyId = propertySummary;
  }
  if (unitNumber) payload.unitNumber = unitNumber;

  return payload;
}

// ============================================================================
// GET /api/invoices/[id] - Get single invoice
// Staff (financial_management) can read any invoice; tenants can only read
// their own (mirrors the PDF route's access model).
// ============================================================================
export const GET = withPermissionAndDB([
  "financial_management",
  "payment_portal",
  "payment_history",
])(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    {
      params,
      tenantIdentityIds,
    }: {
      params: Promise<{ id: string }>;
      tenantIdentityIds?: Types.ObjectId[];
    },
  ) => {
  try {
    const { id } = await params;

    if (!Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    const invoice = await Invoice.findById(id)
      .populate("tenantId", "firstName lastName email phone")
      .populate(
        "propertyId",
        "name address units._id units.unitNumber",
      )
      .populate("leaseId", "startDate endDate terms unitId")
      .populate({
        path: "paymentIds",
        select: "amount paidDate paymentMethod status dueDate type",
      });

    if (!invoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    if (user.isTenant) {
      const invoiceTenantId =
        invoice.tenantId && typeof invoice.tenantId === "object" && "_id" in invoice.tenantId
          ? (invoice.tenantId as { _id: unknown })._id
          : invoice.tenantId;
      const ownsInvoice =
        invoiceTenantId != null &&
        (tenantIdentityIds?.some(
          (tid) => tid.toString() === String(invoiceTenantId),
        ) ??
          false);
      if (!ownsInvoice) {
        return createErrorResponse("Access denied", 403);
      }
    }

    // Surface an accurate, time-sensitive status without mutating the DB on read.
    // A daily cron persists transitions; this keeps reads correct between runs.
    const payload = serializeInvoiceForClient(invoice);
    payload.status = computeEffectiveInvoiceStatus(invoice);

    return createSuccessResponse(payload, "Invoice retrieved successfully");
  } catch (error) {
    return handleApiError(error, "Failed to retrieve invoice");
  }
});

// ============================================================================
// PUT /api/invoices/[id] - Update invoice
// ============================================================================
export const PUT = withPermissionAndDB("financial_management")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
  try {
    const { id } = await params;
    const body = await request.json();

    if (!Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    const parsed = invoiceUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return createErrorResponse(
        formatInvoiceUpdateValidationError(parsed.error),
        400,
      );
    }

    // Find existing invoice
    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    // PAID and CANCELLED are terminal — a paid invoice is a settled charge,
    // a cancelled one is a voided charge whose balance must stay 0.
    if (invoice.status === InvoiceStatus.PAID) {
      return createErrorResponse("Cannot update paid invoices", 400);
    }
    if (invoice.status === InvoiceStatus.CANCELLED) {
      return createErrorResponse("Cannot update cancelled invoices", 400);
    }

    // Extract updatable fields
    const {
      invoiceNumber,
      dueDate,
      issueDate,
      lineItems,
      notes,
      status,
      taxAmount,
      discountAmount,
    } = parsed.data;

    if (invoiceNumber !== invoice.invoiceNumber) {
      invoice.invoiceNumber = invoiceNumber;
    }

    invoice.issueDate = new Date(issueDate);

    invoice.dueDate = new Date(dueDate);
    const leaseGraceDays = invoice.leaseId
      ? (
          await Lease.findById(invoice.leaseId)
            .select("terms.paymentConfig.lateFeeConfig.gracePeriodDays")
            .lean()
        )?.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays
      : undefined;
    const gracePeriodDays = Math.max(0, Number(leaseGraceDays ?? 5));
    // Keep edited due dates under the same lease-level late-fee policy used by
    // generated invoices; a hard-coded five days made the two paths disagree.
    invoice.gracePeriodEnd = new Date(
      new Date(dueDate).getTime() +
        gracePeriodDays * 24 * 60 * 60 * 1000,
    );

    invoice.taxAmount = taxAmount;

    invoice.discountAmount = discountAmount;

    invoice.lineItems = lineItems.map((item) => ({
      description: item.description,
      amount: item.unitPrice * item.quantity,
      type: item.type as InvoiceType,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      dueDate: item.dueDate ? new Date(item.dueDate) : undefined,
    })) as any;

    invoice.notes = notes || undefined;

    // The only status change accepted here is an explicit void. Everything
    // else (scheduled/issued/partial/overdue/paid) is derived by the model's
    // pre-save hook from dates and payments, so a client-sent value would
    // either be redundant or wrong.
    if (status === InvoiceStatus.CANCELLED) {
      if (invoice.amountPaid > 0) {
        return createErrorResponse(
          "Cannot cancel an invoice that has received payments",
          400,
        );
      }
      invoice.status = InvoiceStatus.CANCELLED;
    }

    // Friendly pre-check: the model validators reject a total below the amount
    // already paid, but with a message that doesn't tell the user what to fix.
    if (invoice.status !== InvoiceStatus.CANCELLED) {
      const newSubtotal = invoice.lineItems.reduce(
        (sum: number, item: any) => sum + (item.amount || 0),
        0,
      );
      const newTotal = Math.max(
        0,
        newSubtotal + (invoice.taxAmount || 0) - (invoice.discountAmount || 0),
      );
      if (invoice.amountPaid > newTotal) {
        return createErrorResponse(
          "New total cannot be less than the amount already paid",
          400,
        );
      }
    }

    // save() runs the pre-save hook: it recomputes subtotal/totalAmount/
    // balanceRemaining (discount included) and re-derives the status — e.g.
    // an overdue invoice whose due date was extended goes back to issued.
    await invoice.save();

    const updatedInvoice = await Invoice.findById(invoice._id)
      .populate("tenantId", "firstName lastName email")
      .populate(
        "propertyId",
        "name address units._id units.unitNumber",
      )
      .populate("leaseId", "startDate endDate unitId");

    return createSuccessResponse(
      serializeInvoiceForClient(updatedInvoice),
      "Invoice updated successfully",
    );
  } catch (error) {
    return handleApiError(error, "Failed to update invoice");
  }
});

// ============================================================================
// DELETE /api/invoices/[id] - Soft delete invoice
// ============================================================================
export const DELETE = withPermissionAndDB("financial_management")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
  try {
    const { id } = await params;

    if (!Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    // Find the invoice
    const invoice = await Invoice.findById(id);
    if (!invoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    // Check if invoice has payments
    if (invoice.amountPaid > 0) {
      return createErrorResponse(
        "Cannot delete invoice that has received payments",
        400,
      );
    }

    // Soft delete the invoice
    await Invoice.findByIdAndUpdate(id, {
      $set: {
        deletedAt: new Date(),
        status: InvoiceStatus.CANCELLED,
      },
    });

    return createSuccessResponse({ id }, "Invoice deleted successfully");
  } catch (error) {
    return handleApiError(error, "Failed to delete invoice");
  }
});

// ============================================================================
// PATCH /api/invoices/[id] - Partial update invoice
// ============================================================================
export const PATCH = withPermissionAndDB("financial_management")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
  try {
    const { id } = await params;
    const body = await request.json();

    if (!Types.ObjectId.isValid(id)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    // Find existing invoice
    const existingInvoice = await Invoice.findById(id);
    if (!existingInvoice) {
      return createErrorResponse("Invoice not found", 404);
    }

    // Handle specific operations
    const { operation, ...data } = body;

    let result;

    switch (operation) {
      case "add_payment":
        result = await handleAddPayment(existingInvoice, data);
        break;

      default:
        return createErrorResponse("Invalid operation", 400);
    }

    return createSuccessResponse(result, "Invoice updated successfully");
  } catch (error) {
    return handleApiError(error, "Failed to update invoice");
  }
});

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

async function handleAddPayment(invoice: any, data: any) {
  const {
    paymentId,
    amount,
    paymentMethod = "manual",
    paidDate = new Date(),
  } = data;

  if (!amount || amount <= 0) {
    throw new Error("Valid payment amount is required");
  }

  if (invoice.status === InvoiceStatus.CANCELLED) {
    throw new Error("Cannot record a payment for a cancelled invoice");
  }
  if (Number(invoice.balanceRemaining ?? 0) <= 0) {
    throw new Error("Invoice is already paid");
  }
  if (Number(amount) > Number(invoice.balanceRemaining)) {
    throw new Error("Payment amount exceeds invoice balance");
  }

  const parsedPaidDate = new Date(paidDate);
  if (Number.isNaN(parsedPaidDate.getTime())) {
    throw new Error("Invalid payment date");
  }

  const normalizeMethod = (method: string): PaymentMethod => {
    switch (method) {
      case "credit_card":
        return PaymentMethod.CREDIT_CARD;
      case "debit_card":
        return PaymentMethod.DEBIT_CARD;
      case "bank_transfer":
        return PaymentMethod.BANK_TRANSFER;
      case "ach":
        return PaymentMethod.ACH;
      case "check":
        return PaymentMethod.CHECK;
      case "cash":
      case "manual":
        return PaymentMethod.CASH;
      case "money_order":
        return PaymentMethod.MONEY_ORDER;
      case "online":
        return PaymentMethod.CREDIT_CARD;
      default:
        return PaymentMethod.OTHER;
    }
  };

  if (paymentId) {
    const payment = await Payment.findById(paymentId);
    if (!payment) {
      throw new Error("Payment not found");
    }
    await financeDAL.allocatePayment({
      paymentId: String(payment._id),
      invoiceId: String(invoice._id),
      paymentAmount: Number(amount),
    });
  } else {
    const transactionId =
      typeof data.transactionId === "string"
        ? data.transactionId.trim()
        : undefined;
    const notes =
      typeof data.notes === "string" ? data.notes.trim() : undefined;
    const paymentResult =
      await paymentInvoiceLinkingService.recordManualPayment({
        tenantId: String(invoice.tenantId),
        leaseId: invoice.leaseId?.toString(),
        amount: Number(amount),
        paymentMethod: normalizeMethod(String(paymentMethod)),
        paymentDate: parsedPaidDate,
        transactionId: transactionId || undefined,
        notes: notes || `Manual payment for invoice ${invoice.invoiceNumber}`,
        specificInvoiceId: String(invoice._id),
      });

    if (!paymentResult.success) {
      throw new Error(
        paymentResult.errors.join(", ") || "Payment could not be applied",
      );
    }
  }

  return Invoice.findById(invoice._id);
}
