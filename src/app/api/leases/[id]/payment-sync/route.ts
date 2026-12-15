/**
 * PropertyPro - Lease Payment Synchronization API
 * Comprehensive API for managing synchronized payment processing, status updates, and invoice generation
 */

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  withAccessAndDB,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  InvoiceStatus,
  LeaseStatus,
  PaymentStatus,
  UserRole,
} from "@/types";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import { isLeaseTenantUser } from "@/lib/lease-access";
import { autoInvoiceGenerationService } from "@/lib/services/auto-invoice-generation.service";
import { Invoice, Lease, Payment } from "@/models";
import { Types } from "mongoose";
import { computeEffectiveInvoiceStatus } from "@/lib/invoice/invoice-shared";

const PAYMENT_SYNC_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: ["lease_view", "lease_management", "payment_processing"],
  match: "any" as const,
};

// ============================================================================
// POST /api/leases/[id]/payment-sync - Setup comprehensive payment system
// ============================================================================
export const POST = withPermissionAndDB([
  "payment_processing",
  "lease_management",
])(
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

      // Verify lease exists and user has access
      const lease = await Lease.findOne({ _id: leaseId, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Draft/pending leases are billed by activation; ended leases must not
      // be re-billed (their unbilled charges were voided at lease end).
      if (lease.status !== LeaseStatus.ACTIVE) {
        return createErrorResponse(
          `Payment system can only be set up for an active lease (current status: ${lease.status})`,
          409
        );
      }

      const body = await request.json().catch(() => ({}));
      const { autoGenerateInvoices = true, autoEmailInvoices = false } = body;

      // #6 (single billing paradigm): the Invoice IS the charge. This route no
      // longer creates standalone Payment obligations. The old path
      // (leasePaymentSyncService.setupLeasePaymentSystem) both duplicated the
      // charge AND threw on a stale `tenantId.userId` populate, so it 500'd on
      // every call. Instead, ensure this lease's rent + deposit invoices exist.
      // Idempotent: auto-invoice skips any due-date already billed, so calling
      // this after POST /api/leases already generated them creates nothing new.
      const genResult =
        await autoInvoiceGenerationService.generateInvoicesForLease(leaseId, {
          generateOnLeaseCreation: true,
          generateMonthlyRent: autoGenerateInvoices,
          generateSecurityDeposit: (lease.terms?.securityDeposit || 0) > 0,
          advanceMonths: lease.terms?.paymentConfig?.advancePaymentMonths || 0,
          gracePeriodDays:
            lease.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays || 5,
          autoIssue: false,
          autoEmail: autoEmailInvoices,
        });

      if (!genResult.success) {
        return createErrorResponse(
          `Payment system setup failed: ${genResult.errors.join(", ")}`,
          500
        );
      }

      return createSuccessResponse(
        {
          syncResult: genResult,
          message: "Payment system setup completed successfully",
          details: {
            // Standalone payment obligations are no longer created — the charge
            // is the Invoice. `paymentsCreated` is kept (0) for response-shape
            // backward compatibility with existing callers.
            paymentsCreated: 0,
            invoicesGenerated: genResult.invoicesGenerated,
            emailsSent: genResult.emailsSent,
            leaseStatusUpdated: false,
            warnings: genResult.warnings,
          },
        },
        "Payment system synchronized successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/leases/[id]/payment-sync - Update payment status with synchronization
// ============================================================================
export const PUT = withPermissionAndDB([
  "payment_processing",
  "lease_management",
])(
  async (
    _user: AuthenticatedAccessUser,
    _request: NextRequest,
    _context: { params: Promise<{ id: string }> }
  ) =>
    createErrorResponse(
      "This legacy payment-status endpoint is retired. Record receipts through /api/payments/record or use a verified gateway flow so invoice allocation remains atomic.",
      410
    )
);

// ============================================================================
// GET /api/leases/[id]/payment-sync - Get payment synchronization status
// ============================================================================
export const GET = withAccessAndDB(PAYMENT_SYNC_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id: leaseId } = await params;

      if (!Types.ObjectId.isValid(leaseId)) {
        return createErrorResponse("Invalid lease ID", 400);
      }

      // Verify lease exists and user has access. Lease.tenantId refs User
      // directly, so populate it flat — the old nested `tenantId.userId`
      // populate threw under Mongoose strictPopulate (User has no userId field).
      const lease = await Lease.findOne({ _id: leaseId, deletedAt: null })
        .populate("tenantId", "firstName lastName email")
        .populate("propertyId", "name address");

      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      if (user.isTenant && !isLeaseTenantUser(user, lease)) {
        return createErrorResponse("You can only view your own leases", 403);
      }

      // Get all payments for this lease
      const payments = await Payment.find({
        leaseId: new Types.ObjectId(leaseId),
        status: { $in: [PaymentStatus.PAID, PaymentStatus.PARTIAL] },
        deletedAt: null,
      }).sort({ paidDate: 1, createdAt: 1 });
      const invoices = await Invoice.find({
        leaseId: new Types.ObjectId(leaseId),
        deletedAt: null,
      })
        .select(
          "status issueDate dueDate totalAmount amountPaid balanceRemaining emailSent"
        )
        .lean();

      const now = new Date();
      const effectiveInvoices = invoices.map((invoice) => ({
        ...invoice,
        status: computeEffectiveInvoiceStatus(invoice, now),
      }));
      // Invoice is the obligation; Payment rows above are receipts only.
      const summary = effectiveInvoices.reduce(
        (acc, invoice) => {
          if (invoice.status === InvoiceStatus.CANCELLED) return acc;
          acc.totalDue += invoice.totalAmount || 0;
          acc.totalPaid += invoice.amountPaid || 0;

          if (invoice.status === InvoiceStatus.OVERDUE) {
            acc.totalOverdue += invoice.balanceRemaining || 0;
          }

          if (
            invoice.dueDate &&
            new Date(invoice.dueDate) > now &&
            (invoice.balanceRemaining || 0) > 0
          ) {
            acc.upcomingPayments += 1;
          }

          return acc;
        },
        { totalDue: 0, totalPaid: 0, totalOverdue: 0, upcomingPayments: 0 }
      );

      // Calculate invoice status
      const invoiceStatus = {
        generated: effectiveInvoices.length,
        sent: effectiveInvoices.filter((invoice) => invoice.emailSent).length,
        pending: effectiveInvoices.filter((invoice) =>
          [
            InvoiceStatus.SCHEDULED,
            InvoiceStatus.ISSUED,
            InvoiceStatus.PARTIAL,
          ].includes(invoice.status as InvoiceStatus)
        ).length,
        overdue: effectiveInvoices.filter(
          (invoice) => invoice.status === InvoiceStatus.OVERDUE
        ).length,
      };

      // Get automation status from lease configuration
      const automationStatus = {
        autoCreatePayments: false,
        autoGenerateInvoices:
          lease.terms?.paymentConfig?.autoGenerateInvoices ?? false,
        autoEmailInvoices:
          lease.terms?.paymentConfig?.autoEmailInvoices ?? false,
        prorationEnabled: lease.terms?.paymentConfig?.prorationEnabled ?? false,
      };

      return createSuccessResponse({
        lease: {
          _id: lease._id,
          status: lease.status,
          startDate: lease.startDate,
          endDate: lease.endDate,
          tenant: lease.tenantId,
          property: lease.propertyId,
        },
        payments,
        summary: {
          ...summary,
          paymentProgress:
            summary.totalDue > 0
              ? (summary.totalPaid / summary.totalDue) * 100
              : 0,
        },
        invoiceStatus,
        automationStatus,
        syncEnabled: true,
        lastSyncDate: new Date(),
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PATCH /api/leases/[id]/payment-sync - Generate and sync invoices
// ============================================================================
export const PATCH = withPermissionAndDB([
  "payment_processing",
  "lease_management",
])(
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

      const body = await request.json().catch(() => ({}));
      const { autoEmailToTenant = false } = body;

      const lease = await Lease.findOne({ _id: leaseId, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Draft/pending leases are billed by activation; ended leases must not
      // be re-billed (their unbilled charges were voided at lease end).
      if (lease.status !== LeaseStatus.ACTIVE) {
        return createErrorResponse(
          `Invoices can only be generated for an active lease (current status: ${lease.status})`,
          409
        );
      }

      // #6: the Invoice is the charge, so "generate invoices" means generating
      // Invoice docs from the lease terms — not PDFs rendered from standalone
      // Payment obligations. Idempotent: already-billed due dates are skipped.
      const result = await autoInvoiceGenerationService.generateInvoicesForLease(
        leaseId,
        {
          generateOnLeaseCreation: true,
          generateMonthlyRent: true,
          generateSecurityDeposit: (lease.terms?.securityDeposit || 0) > 0,
          advanceMonths: lease.terms?.paymentConfig?.advancePaymentMonths || 0,
          gracePeriodDays:
            lease.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays || 5,
          autoIssue: false,
          autoEmail: autoEmailToTenant,
        }
      );

      if (result.errors.length > 0) {
        return createErrorResponse(
          `Invoice generation completed with errors: ${result.errors.join(
            ", "
          )}`,
          207 // Multi-status
        );
      }

      return createSuccessResponse(
        {
          generated: result.invoicesGenerated,
          emailsSent: result.emailsSent,
          errors: result.errors,
          warnings: result.warnings,
          message: "Invoices generated and synchronized successfully",
        },
        "Invoices synchronized successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
