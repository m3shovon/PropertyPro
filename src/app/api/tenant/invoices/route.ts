/**
 * PropertyPro - Tenant Invoices API
 * API endpoint for tenants to view their invoices
 */

import { NextRequest } from "next/server";
import { Invoice } from "@/models";
import { UserRole } from "@/types";
import { Types } from "mongoose";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  buildEffectiveOverdueInvoiceFilter,
  computeEffectiveInvoiceStatus,
  getInvoiceUnitNumber,
  UNPAID_INVOICE_STATUSES,
} from "@/lib/invoice/invoice-shared";
import { tenantScopeIds } from "@/lib/tenant-utils";

// GET /api/tenant/invoices - Get tenant's invoices
export const GET = withPermissionAndDB("payment_history", {
  roles: [UserRole.TENANT],
})(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    context?: { tenantIdentityIds?: Types.ObjectId[] }
  ) => {
    try {
      const { searchParams } = new URL(request.url);
      const parsedPage = Number.parseInt(searchParams.get("page") || "1", 10);
      const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
      // Same ceiling as parsePaginationParams — callers needing more than one
      // page must paginate (see fetchAllPages).
      const parsedLimit = Number.parseInt(searchParams.get("limit") || "12", 10);
      const limit = Math.min(
        Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 12,
        100
      );
      const status = searchParams.get("status");
      const leaseId = searchParams.get("leaseId");
      const sortBy = searchParams.get("sortBy") || "dueDate";
      const sortOrder = searchParams.get("sortOrder") || "desc";

      // Match every identity id (User _id + Tenant-profile _id) so a tenant's
      // drifted Invoice.tenantId records still appear — the same rule the
      // payment summary and dashboard use, so the Pay Rent list can't disagree
      // with the "amount owed" card above it.
      const tenantIds = tenantScopeIds(context?.tenantIdentityIds, user.id);

      const query: any = {
        tenantId: { $in: tenantIds },
        deletedAt: null,
      };

      if (leaseId) {
        if (!Types.ObjectId.isValid(leaseId)) {
          return createErrorResponse("Invalid lease ID", 400);
        }
        query.leaseId = new Types.ObjectId(leaseId);
      }

      if (status === "unpaid") {
        // Bounded server-side filter for the Pay Rent walk: only payable
        // invoices, so fetchAllPages is not walking the tenant's whole history.
        query.status = { $in: UNPAID_INVOICE_STATUSES };
      } else if (status === "overdue") {
        Object.assign(query, buildEffectiveOverdueInvoiceFilter());
      } else if (status && status !== "all") {
        query.status = status;
      }

      const skip = (page - 1) * limit;
      const sort: any = {};
      sort[sortBy] = sortOrder === "asc" ? 1 : -1;

      const [invoices, total, summarySource] = await Promise.all([
        Invoice.find(query)
          .populate(
            "propertyId",
            "name address units._id units.unitNumber"
          )
          .populate("leaseId", "startDate endDate unitId")
          .sort(sort)
          .skip(skip)
          .limit(limit)
          .lean(),
        Invoice.countDocuments(query),
        Invoice.find(query)
          .select(
            "status issueDate dueDate totalAmount amountPaid balanceRemaining"
          )
          .lean(),
      ]);

      const pages = Math.ceil(total / limit);
      const hasNext = page < pages;
      const hasPrev = page > 1;

      const now = new Date();
      const enrichedInvoices = invoices.map((invoice) => {
        const effectiveStatus = computeEffectiveInvoiceStatus(invoice, now);
        const unitNumber = getInvoiceUnitNumber(invoice);
        const property = invoice.propertyId as unknown;
        let propertySummary: unknown = property;
        if (property && typeof property === "object" && !Array.isArray(property)) {
          const { units: _units, ...withoutUnits } = property as unknown as Record<
            string,
            unknown
          >;
          propertySummary = withoutUnits;
        }
        let daysOverdue = undefined;
        if (effectiveStatus === "overdue" && invoice.dueDate) {
          const diffTime = now.getTime() - new Date(invoice.dueDate).getTime();
          daysOverdue = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        }
        return {
          ...invoice,
          propertyId: propertySummary,
          ...(unitNumber ? { unitNumber } : {}),
          status: effectiveStatus,
          daysOverdue,
        };
      });

      const effectiveSummarySource = summarySource.map((invoice) => ({
        ...invoice,
        status: computeEffectiveInvoiceStatus(invoice, now),
      }));

      const summary = {
        total: total,
        totalAmount: effectiveSummarySource.reduce(
          (sum, inv) => sum + (inv.totalAmount || 0),
          0
        ),
        amountPaid: effectiveSummarySource.reduce(
          (sum, inv) => sum + (inv.amountPaid || 0),
          0
        ),
        balanceRemaining: effectiveSummarySource.reduce(
          (sum, inv) => sum + (inv.balanceRemaining || 0),
          0
        ),
        byStatus: {
          scheduled: effectiveSummarySource.filter(
            (inv) => inv.status === "scheduled"
          ).length,
          issued: effectiveSummarySource.filter((inv) => inv.status === "issued")
            .length,
          partial: effectiveSummarySource.filter(
            (inv) => inv.status === "partial"
          ).length,
          paid: effectiveSummarySource.filter((inv) => inv.status === "paid")
            .length,
          overdue: effectiveSummarySource.filter(
            (inv) => inv.status === "overdue"
          ).length,
          cancelled: effectiveSummarySource.filter(
            (inv) => inv.status === "cancelled"
          ).length,
        },
      };

      return createSuccessResponse(
        {
          invoices: enrichedInvoices,
          pagination: {
            page,
            limit,
            total,
            pages,
            hasNext,
            hasPrev,
          },
          summary,
        },
        "Invoices retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
