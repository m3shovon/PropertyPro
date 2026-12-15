/**
 * PropertyPro - Payment Receipt PDF
 * GET /api/payments/[id]/receipt/pdf
 *
 * Generates a receipt PDF for a completed payment using the shared receipt
 * renderer. Accessible to finance staff and to the owning tenant, mirroring the
 * access rules of GET /api/payments/[id].
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Payment } from "@/models";
import { UserRole, PaymentStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  withAccessAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import { generateReceiptPdfBuffer } from "@/lib/services/receipt-pdf.service";
import { isOwnedTenantId } from "@/lib/tenant-utils";

const PAYMENT_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "payment_processing",
    "financial_management",
    "financial_reports",
  ],
  match: "any" as const,
};

// A BSON ObjectId exposes its own `._id`/`.id` getters that return itself, so
// recursing into `record._id` here would spin forever on a populated field's
// raw ObjectId. Unwrap exactly one level (populated doc -> its _id) and
// stringify — .toString() on an ObjectId (however it got here) already
// yields the correct hex id, so no further recursion is needed.
const resolveId = (value: unknown): string | null => {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const id = record._id ?? record.id ?? value;
    const str = String(id);
    return str === "[object Object]" ? null : str;
  }
  return null;
};

export const GET = withAccessAndDB(PAYMENT_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    {
      params,
      tenantIdentityIds,
    }: {
      params: Promise<{ id: string }>;
      tenantIdentityIds?: { toString(): string }[];
    }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid payment ID", 400);
      }

      const payment = await Payment.findById(id)
        .populate("propertyId", "name address")
        .populate("tenantId", "firstName lastName email phone");

      if (!payment) {
        return createErrorResponse("Payment not found", 404);
      }

      // Tenants may only download their own receipts. Match every identity id
      // (User _id + Tenant-profile _id) so a drifted Payment.tenantId still
      // resolves to its owner — mirroring the sibling tenant payment routes.
      if (user.isTenant) {
        const tenantId = resolveId(payment.tenantId);
        if (!isOwnedTenantId(tenantId, tenantIdentityIds, user.id)) {
          return createErrorResponse(
            "You can only download your own receipts",
            403
          );
        }
      }

      // A receipt only exists once money has been received.
      if (payment.status !== PaymentStatus.PAID) {
        return createErrorResponse(
          "Receipt only available for completed payments",
          400
        );
      }

      const pdfBuffer = await generateReceiptPdfBuffer(payment as any);

      return new Response(new Uint8Array(pdfBuffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="receipt-${id
            .slice(-8)
            .toUpperCase()}.pdf"`,
        },
      });
    } catch (error) {
      return createErrorResponse(
        error instanceof Error ? error.message : "Failed to generate receipt",
        500
      );
    }
  }
);
