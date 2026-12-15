/**
 * PropertyPro - Lease Invoice Generation API
 * API endpoint to generate invoices for a specific lease
 */

import { NextRequest } from "next/server";
import { Lease } from "@/models";
import { autoInvoiceGenerationService } from "@/lib/services/auto-invoice-generation.service";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { Types } from "mongoose";
import { LeaseStatus } from "@/types";
import {
  calculateProratedMonthlyRent,
  getLeaseRentDueDates,
} from "@/lib/billing/date-algorithms";
import { getAdvancePaymentConfigError } from "@/lib/invoice/generation-algorithms";

// ============================================================================
// POST /api/leases/[id]/generate-invoices - Generate invoices for lease
// ============================================================================
export const POST = withPermissionAndDB("financial_management")(
  async (
    _user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
  try {
    const { id: leaseId } = await params;

    if (!Types.ObjectId.isValid(leaseId)) {
      return createErrorResponse("Invalid lease ID", 400);
    }

    // Verify lease exists
    const lease = await Lease.findOne({ _id: leaseId, deletedAt: null });
    if (!lease) {
      return createErrorResponse("Lease not found", 404);
    }

    // Draft/pending leases are billed by activation; ended leases must not be
    // re-billed (their unbilled charges were voided when the lease ended).
    if (lease.status !== LeaseStatus.ACTIVE) {
      return createErrorResponse(
        `Invoices can only be generated for an active lease (current status: ${lease.status})`,
        409
      );
    }

    const body = await request.json();
    const {
      generateOnLeaseCreation = true,
      generateMonthlyRent = true,
      generateSecurityDeposit = true,
      advanceMonths = 0,
      gracePeriodDays = 5,
      autoIssue = false,
      autoEmail = false,
    } = body;
    const advancePaymentError = getAdvancePaymentConfigError(advanceMonths);
    if (advancePaymentError) {
      return createErrorResponse(advancePaymentError, 400);
    }

    // Generate invoices using the service
    const result = await autoInvoiceGenerationService.generateInvoicesForLease(
      leaseId,
      {
        generateOnLeaseCreation,
        generateMonthlyRent,
        generateSecurityDeposit,
        advanceMonths,
        gracePeriodDays,
        autoIssue,
        autoEmail,
      }
    );

    if (!result.success && result.errors.length > 0) {
      return createErrorResponse(
        `Invoice generation failed: ${result.errors.join(", ")}`,
        400
      );
    }

    return createSuccessResponse(
      {
        invoicesGenerated: result.invoicesGenerated,
        invoiceIds: result.invoiceIds,
        errors: result.errors,
        warnings: result.warnings,
        lease: {
          id: lease._id,
          startDate: lease.startDate,
          endDate: lease.endDate,
          rentAmount: lease.terms.rentAmount,
        },
      },
      `Successfully generated ${result.invoicesGenerated} invoices`
    );
  } catch (error) {
    return handleApiError(error, "Failed to generate invoices");
  }
  }
);

// ============================================================================
// GET /api/leases/[id]/generate-invoices - Preview invoice generation
// ============================================================================
export const GET = withPermissionAndDB("financial_management")(
  async (
    _user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
  try {
    const { id: leaseId } = await params;

    if (!Types.ObjectId.isValid(leaseId)) {
      return createErrorResponse("Invalid lease ID", 400);
    }

    // Verify lease exists
    const lease = await Lease.findOne({ _id: leaseId, deletedAt: null }).populate(
      "tenantId propertyId"
    );
    if (!lease) {
      return createErrorResponse("Lease not found", 404);
    }

    const { searchParams } = new URL(request.url);
    const generateSecurityDeposit =
      searchParams.get("generateSecurityDeposit") === "true";
    const advanceMonths = parseInt(searchParams.get("advanceMonths") || "0");
    const advancePaymentError = getAdvancePaymentConfigError(advanceMonths);
    if (advancePaymentError) {
      return createErrorResponse(advancePaymentError, 400);
    }
    const gracePeriodDays = parseInt(
      searchParams.get("gracePeriodDays") || "5"
    );

    // Calculate what invoices would be generated
    const preview = calculateInvoicePreview(lease, {
      generateSecurityDeposit,
      advanceMonths,
      gracePeriodDays,
    });
    const tenant = lease.tenantId as unknown as {
      firstName?: string;
      lastName?: string;
    };
    const property = lease.propertyId as unknown as { name?: string };

    return createSuccessResponse(
      {
        lease: {
          id: lease._id,
          tenantName: `${tenant.firstName || ""} ${
            tenant.lastName || ""
          }`.trim(),
          propertyName: property.name || "Property",
          startDate: lease.startDate,
          endDate: lease.endDate,
          rentAmount: lease.terms.rentAmount,
          securityDeposit: lease.terms.securityDeposit,
        },
        preview,
      },
      "Invoice generation preview calculated"
    );
  } catch (error) {
    return handleApiError(error, "Failed to calculate invoice preview");
  }
  }
);

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

interface InvoicePreviewItem {
  type: string;
  description: string;
  amount: number;
  dueDate: Date;
  issueDate: Date;
}

function calculateInvoicePreview(
  lease: any,
  config: {
    generateSecurityDeposit: boolean;
    advanceMonths: number;
    gracePeriodDays: number;
  }
): {
  totalInvoices: number;
  totalAmount: number;
  invoices: InvoicePreviewItem[];
} {
  const invoices: InvoicePreviewItem[] = [];
  let totalAmount = 0;

  // Security deposit invoice
  if (config.generateSecurityDeposit && lease.terms.securityDeposit > 0) {
    const dueDate = new Date(lease.startDate);
    dueDate.setDate(dueDate.getDate() - 7);

    const issueDate = new Date();

    invoices.push({
      type: "security_deposit",
      description: "Security Deposit",
      amount: lease.terms.securityDeposit,
      dueDate,
      issueDate,
    });

    totalAmount += lease.terms.securityDeposit;
  }

  // Monthly rent invoices
  const startDate = new Date(lease.startDate);
  const endDate = new Date(lease.endDate);
  const rentDueDay = lease.terms.paymentConfig?.rentDueDay || 1;

  const dueDates = getLeaseRentDueDates(startDate, endDate, rentDueDay);

  for (const dueDate of dueDates) {
    const issueDate = new Date(dueDate);
    issueDate.setDate(issueDate.getDate() - 7);
    const rentAmount = calculateProratedMonthlyRent(
      lease.terms.rentAmount,
      startDate,
      endDate,
      dueDate,
      lease.terms.paymentConfig?.prorationEnabled === true,
      lease.terms.paymentConfig?.roundingMethod || "round"
    );
    const description =
      rentAmount < lease.terms.rentAmount
        ? "Monthly Rent (Prorated)"
        : "Monthly Rent";

    invoices.push({
      type: "monthly_rent",
      description,
      amount: rentAmount,
      dueDate: new Date(dueDate),
      issueDate,
    });

    totalAmount += rentAmount;
  }

  return {
    totalInvoices: invoices.length,
    totalAmount,
    invoices: invoices.sort(
      (a, b) => a.dueDate.getTime() - b.dueDate.getTime()
    ),
  };
}
