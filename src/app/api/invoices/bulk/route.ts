/**
 * PropertyPro - Invoice Bulk Operations API
 * Handle bulk operations on multiple invoices
 */

import { NextRequest } from "next/server";
import { Invoice } from "@/models";
import { InvoiceStatus, InvoiceType } from "@/types";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  AuthenticatedAccessUser,
} from "@/lib/api-utils";
import { Types } from "mongoose";
import { paymentInvoiceLinkingService } from "@/lib/services/payment-invoice-linking.service";
import { computeEffectiveInvoiceStatus } from "@/lib/invoice/invoice-shared";

interface BulkOperationResult {
  successful: Array<Record<string, unknown>>;
  failed: Array<{ invoiceId: Types.ObjectId; error: string }>;
  totalProcessed: number;
}

// ============================================================================
// POST /api/invoices/bulk - Perform bulk operations on invoices
// ============================================================================
export const POST = withPermissionAndDB("financial_management")(
  async (_user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const body = await request.json();
    const { operation, invoiceIds, data = {} } = body;

    if (!operation) {
      return createErrorResponse("Operation is required", 400);
    }

    if (!invoiceIds || !Array.isArray(invoiceIds) || invoiceIds.length === 0) {
      return createErrorResponse("Invoice IDs are required", 400);
    }

    // Validate invoice IDs
    const objectIds = invoiceIds.map((id: string) => {
      if (!Types.ObjectId.isValid(id)) {
        throw new Error(`Invalid invoice ID: ${id}`);
      }
      return new Types.ObjectId(id);
    });

    let result;

    switch (operation) {
      case "mark_paid":
        result = await bulkMarkAsPaid(objectIds, data);
        break;

      case "add_late_fees":
        result = await bulkAddLateFees(objectIds, data);
        break;

      default:
        return createErrorResponse("Invalid operation", 400);
    }

    return createSuccessResponse(
      result,
      `Bulk ${operation} completed successfully`
    );
  } catch (error) {
    return handleApiError(error, "Failed to perform bulk operation");
  }
});

// ============================================================================
// BULK OPERATION FUNCTIONS
// ============================================================================

async function bulkMarkAsPaid(invoiceIds: Types.ObjectId[], data: any) {
  const { paymentMethod = "manual", paidDate = new Date() } = data;

  const results: BulkOperationResult = {
    successful: [],
    failed: [],
    totalProcessed: 0,
  };

  for (const invoiceId of invoiceIds) {
    try {
      const invoice = await Invoice.findById(invoiceId);
      if (!invoice) {
        results.failed.push({ invoiceId, error: "Invoice not found" });
        continue;
      }

      if (invoice.status === InvoiceStatus.PAID) {
        results.failed.push({ invoiceId, error: "Invoice already paid" });
        continue;
      }

      const paymentResult =
        await paymentInvoiceLinkingService.recordManualPayment({
          tenantId: String(invoice.tenantId),
          leaseId: invoice.leaseId?.toString(),
          amount: invoice.balanceRemaining,
          paymentMethod:
            paymentMethod === "manual" ? "cash" : String(paymentMethod),
          paymentDate: new Date(paidDate),
          notes: `Bulk payment for invoice ${invoice.invoiceNumber}`,
          specificInvoiceId: String(invoice._id),
        });
      if (!paymentResult.success) {
        throw new Error(paymentResult.errors.join(", "));
      }

      results.successful.push({
        invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        amountPaid: paymentResult.totalAmountApplied,
      });
    } catch (error) {
      results.failed.push({
        invoiceId,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
    results.totalProcessed++;
  }

  return results;
}

async function bulkAddLateFees(invoiceIds: Types.ObjectId[], data: any) {
  const { amount, reason = "Late payment" } = data;

  if (!amount || amount <= 0) {
    throw new Error("Valid late fee amount is required");
  }

  const results: BulkOperationResult = {
    successful: [],
    failed: [],
    totalProcessed: 0,
  };

  for (const invoiceId of invoiceIds) {
    try {
      const invoice = await Invoice.findById(invoiceId);
      if (!invoice) {
        results.failed.push({ invoiceId, error: "Invoice not found" });
        continue;
      }

      if (
        invoice.status === InvoiceStatus.CANCELLED ||
        computeEffectiveInvoiceStatus(invoice) !== InvoiceStatus.OVERDUE
      ) {
        results.failed.push({
          invoiceId,
          error: "Late fees can only be added to overdue invoices",
        });
        continue;
      }
      if (
        invoice.gracePeriodEnd &&
        new Date(invoice.gracePeriodEnd).getTime() > Date.now()
      ) {
        results.failed.push({
          invoiceId,
          error: "Late fee grace period has not ended",
        });
        continue;
      }
      if ((invoice.lateFeeAmount ?? 0) > 0 || invoice.lateFeeAppliedDate) {
        results.failed.push({
          invoiceId,
          error: "A late fee has already been applied to this invoice",
        });
        continue;
      }

      // Add late fee
      invoice.lateFeeAmount += amount;
      invoice.lateFeeAppliedDate = new Date();
      invoice.totalAmount += amount;
      invoice.balanceRemaining += amount;

      // Add late fee as line item
      invoice.lineItems.push({
        description: reason,
        amount: amount,
        type: InvoiceType.LATE_FEE,
        dueDate: new Date(),
      });

      await invoice.save();

      results.successful.push({
        invoiceId,
        invoiceNumber: invoice.invoiceNumber,
        lateFeeAmount: amount,
      });
    } catch (error) {
      results.failed.push({
        invoiceId,
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
    results.totalProcessed++;
  }

  return results;
}
