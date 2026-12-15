/**
 * PropertyPro - Invoice Statistics API
 * Comprehensive invoice analytics and status reporting
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { Invoice, Property } from "@/models";
import { InvoiceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { buildEffectiveOverdueInvoiceExpression } from "@/lib/invoice/invoice-shared";

// ============================================================================
// GET /api/invoices/stats - Get comprehensive invoice statistics
// ============================================================================

export const GET = withPermissionAndDB("financial_reports")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { searchParams } = new URL(request.url);
    const timeframe = searchParams.get("timeframe") || "all"; // all, month, quarter, year
    const propertyId = searchParams.get("propertyId");
    const tenantId = searchParams.get("tenantId");
    const leaseId = searchParams.get("leaseId");

    // Build base query. aggregate() bypasses both the model's pre(/^find/)
    // soft-delete filter and Mongoose's string→ObjectId casting, so exclude
    // deleted docs explicitly and cast every id filter.
    let baseQuery: any = { deletedAt: null };

    for (const [name, value] of Object.entries({
      propertyId,
      tenantId,
      leaseId,
    })) {
      if (value && !Types.ObjectId.isValid(value)) {
        return createErrorResponse(`Invalid ${name}`, 400);
      }
    }

    // Apply role-based filtering
    // Single company architecture - Managers can view invoice stats for all properties
    if (user.isTenant) {
      baseQuery.tenantId = new Types.ObjectId(user.id);

      if (tenantId && tenantId !== user.id) {
        return createErrorResponse(
          "You can only view your own invoice statistics",
          403,
        );
      }
    }

    // Apply additional filters
    if (propertyId) {
      baseQuery.propertyId = new Types.ObjectId(propertyId);
    }
    if (tenantId) {
      // Non-tenant roles may inspect other tenants; tenants already validated above
      baseQuery.tenantId = new Types.ObjectId(tenantId);
    }
    if (leaseId) {
      baseQuery.leaseId = new Types.ObjectId(leaseId);
    }

    // Apply timeframe filter
    if (timeframe !== "all") {
      const now = new Date();
      let startDate: Date;

      switch (timeframe) {
        case "month":
          startDate = new Date(now.getFullYear(), now.getMonth(), 1);
          break;
        case "quarter":
          const quarterStart = Math.floor(now.getMonth() / 3) * 3;
          startDate = new Date(now.getFullYear(), quarterStart, 1);
          break;
        case "year":
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
        default:
          startDate = new Date(0); // Beginning of time
      }

      baseQuery.createdAt = { $gte: startDate };
    }

    // Get status counts
    const statusCounts = await Invoice.aggregate([
      { $match: baseQuery },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          totalAmount: { $sum: "$totalAmount" },
          paidAmount: { $sum: "$amountPaid" },
          balanceRemaining: { $sum: "$balanceRemaining" },
        },
      },
    ]);

    // Get total statistics
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const effectiveOverdueExpression =
      buildEffectiveOverdueInvoiceExpression(now);

    const totalStats = await Invoice.aggregate([
      { $match: baseQuery },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          // Total billed excludes cancelled/voided invoices so it isn't
          // inflated by charges that were never owed.
          totalAmount: {
            $sum: {
              $cond: [
                { $ne: ["$status", InvoiceStatus.CANCELLED] },
                "$totalAmount",
                0,
              ],
            },
          },
          // Exclude cancelled invoices here too, so paidAmount stays symmetric
          // with totalAmount (which already excludes them).
          paidAmount: {
            $sum: {
              $cond: [
                { $ne: ["$status", InvoiceStatus.CANCELLED] },
                "$amountPaid",
                0,
              ],
            },
          },
          overdueAmount: {
            $sum: {
              $cond: [effectiveOverdueExpression, "$balanceRemaining", 0],
            },
          },
          overdueCount: {
            $sum: { $cond: [effectiveOverdueExpression, 1, 0] },
          },
          // Age buckets for the overdue page's severity cards. Computed here
          // because the client only ever holds one page of invoices, so
          // counting `daysOverdue > 30` in the browser counted one page's worth.
          // `now` is stamped once so every document is aged against the same
          // instant.
          overdueCritical: {
            $sum: {
              $cond: [
                {
                  $and: [
                    ...effectiveOverdueExpression.$and,
                    { $lt: ["$dueDate", thirtyDaysAgo] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          overdueSevere: {
            $sum: {
              $cond: [
                {
                  $and: [
                    ...effectiveOverdueExpression.$and,
                    { $lt: ["$dueDate", fourteenDaysAgo] },
                    { $gte: ["$dueDate", thirtyDaysAgo] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          // Mean age of overdue invoices, in days. $avg ignores nulls, so
          // non-overdue invoices contribute nothing rather than dragging it to 0.
          overdueAvgDays: {
            $avg: {
              $cond: [
                effectiveOverdueExpression,
                {
                  $divide: [
                    { $subtract: [now, "$dueDate"] },
                    1000 * 60 * 60 * 24,
                  ],
                },
                null,
              ],
            },
          },
        },
      },
    ]);

    // Initialize stats object
    const stats = {
      total: 0,
      scheduled: 0,
      issued: 0,
      paid: 0,
      partial: 0,
      overdue: 0,
      cancelled: 0,
      totalAmount: 0,
      paidAmount: 0,
      overdueAmount: 0,
      overdueCritical: 0,
      overdueSevere: 0,
      overdueAvgDays: 0,
    };

    // Populate status counts
    statusCounts.forEach((status) => {
      const statusKey = status._id as keyof typeof stats;
      if (statusKey in stats && typeof stats[statusKey] === "number") {
        (stats as any)[statusKey] = status.count;
      }
    });

    // Set total statistics
    if (totalStats.length > 0) {
      stats.total = totalStats[0].total;
      stats.totalAmount = totalStats[0].totalAmount;
      stats.paidAmount = totalStats[0].paidAmount;
      stats.overdueAmount = totalStats[0].overdueAmount;
      stats.overdue = totalStats[0].overdueCount ?? 0;
      stats.overdueCritical = totalStats[0].overdueCritical ?? 0;
      stats.overdueSevere = totalStats[0].overdueSevere ?? 0;
      stats.overdueAvgDays = Math.round(totalStats[0].overdueAvgDays ?? 0);
    }

    return createSuccessResponse(
      stats,
      "Invoice statistics retrieved successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});
