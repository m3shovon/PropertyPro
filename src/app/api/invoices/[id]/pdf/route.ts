/**
 * PropertyPro - Invoice PDF Generation API
 * Generate and download PDF invoices
 *
 * Staff (financial_management) can access any invoice PDF; tenants can only
 * download PDFs for their own invoices.
 */

import { NextRequest, NextResponse } from "next/server";
import { Invoice } from "@/models";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { Types } from "mongoose";
import { generateInvoicePdfBuffer } from "@/lib/services/invoice-pdf.service";
import { getInvoicePdfFileName } from "@/lib/invoice/invoice-shared";

const INVOICE_PDF_ACCESS = [
  "financial_management",
  "payment_history",
  "payment_portal",
];

interface InvoicePdfRouteContext {
  params: Promise<{ id: string }>;
  tenantIdentityIds?: Types.ObjectId[];
}

function ownsInvoice(
  tenantIdentityIds: Types.ObjectId[] | undefined,
  invoiceTenantId: unknown
): boolean {
  const targetId =
    invoiceTenantId && typeof invoiceTenantId === "object" && "_id" in invoiceTenantId
      ? (invoiceTenantId as { _id: unknown })._id
      : invoiceTenantId;
  if (!targetId) return false;
  return (
    tenantIdentityIds?.some((id) => id.toString() === String(targetId)) ?? false
  );
}

// ============================================================================
// GET /api/invoices/[id]/pdf - Generate and download invoice PDF
// ============================================================================
export const GET = withPermissionAndDB(INVOICE_PDF_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params, tenantIdentityIds }: InvoicePdfRouteContext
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
        .populate("leaseId", "startDate endDate terms unitId");

      if (!invoice) {
        return createErrorResponse("Invoice not found", 404);
      }

      if (user.isTenant && !ownsInvoice(tenantIdentityIds, invoice.tenantId)) {
        return createErrorResponse("Access denied", 403);
      }

      // Generate the PDF with the same renderer used by on-screen downloads.
      const pdfData = await generateInvoicePdfBuffer(invoice);
      const fileName = getInvoicePdfFileName(invoice.invoiceNumber);

      return new NextResponse(new Uint8Array(pdfData), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      return handleApiError(error, "Failed to generate PDF");
    }
  }
);
