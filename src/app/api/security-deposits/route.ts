/**
 * PropertyPro - Security Deposits API
 * CRUD endpoints for security deposit tracking
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { SecurityDeposit } from "@/models";
import { SecurityDepositStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { Types } from "mongoose";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";

// ============================================================================
// GET /api/security-deposits - List security deposits
// ============================================================================
export const GET = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { searchParams } = new URL(request.url);
    const tenantId = searchParams.get("tenantId");
    const propertyId = searchParams.get("propertyId");
    const leaseId = searchParams.get("leaseId");
    const status = searchParams.get("status");
    const requestedPage = parseInt(searchParams.get("page") || "1", 10);
    const requestedLimit = parseInt(searchParams.get("limit") || "20", 10);
    const page = Number.isFinite(requestedPage)
      ? Math.max(1, requestedPage)
      : 1;
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(100, Math.max(1, requestedLimit))
      : 20;

    const filter: any = { deletedAt: null };

    // Tenant can only see their own deposits
    if (user.isTenant) {
      filter.tenantId = new Types.ObjectId(user.id);
    } else if (tenantId && Types.ObjectId.isValid(tenantId)) {
      filter.tenantId = new Types.ObjectId(tenantId);
    }

    if (propertyId && Types.ObjectId.isValid(propertyId)) {
      filter.propertyId = new Types.ObjectId(propertyId);
    }
    if (leaseId && Types.ObjectId.isValid(leaseId)) {
      filter.leaseId = new Types.ObjectId(leaseId);
    }
    if (
      status &&
      Object.values(SecurityDepositStatus).includes(
        status as SecurityDepositStatus,
      )
    ) {
      filter.status = status;
    }

    const skip = (page - 1) * limit;
    const [deposits, total] = await Promise.all([
      SecurityDeposit.find(filter)
        .populate("tenantId", "firstName lastName email")
        .populate("propertyId", "name")
        .populate("leaseId", "startDate endDate status")
        .populate(
          "invoiceId",
          "invoiceNumber status totalAmount amountPaid balanceRemaining",
        )
        .populate(
          "refundId",
          "amount provider status providerRefundId completedAt",
        )
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SecurityDeposit.countDocuments(filter),
    ]);

    // Summary stats
    const deductionTotalExpression = {
      $reduce: {
        input: { $ifNull: ["$deductions", []] },
        initialValue: 0,
        in: { $add: ["$$value", "$$this.amount"] },
      },
    };
    const hasRefundMovementExpression = {
      $ne: [{ $ifNull: ["$refundId", null] }, null],
    };
    const verifiedRefundAmountExpression = {
      $cond: [
        hasRefundMovementExpression,
        { $ifNull: ["$refundAmount", 0] },
        0,
      ],
    };
    const heldLiabilityExpression = {
      $max: [
        0,
        {
          $subtract: [
            { $ifNull: ["$collectedAmount", 0] },
            {
              $add: [deductionTotalExpression, verifiedRefundAmountExpression],
            },
          ],
        },
      ],
    };
    const summaryPipeline = [
      { $match: filter },
      {
        $group: {
          _id: null,
          totalDeposits: { $sum: "$amount" },
          // A deposit is a liability only to the extent cash was actually
          // collected and has not been deducted or returned.
          totalHeld: {
            $sum: heldLiabilityExpression,
          },
          totalRefunded: {
            $sum: verifiedRefundAmountExpression,
          },
          legacyReportedRefunded: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $not: [hasRefundMovementExpression] },
                    { $gt: [{ $ifNull: ["$refundAmount", 0] }, 0] },
                  ],
                },
                { $ifNull: ["$refundAmount", 0] },
                0,
              ],
            },
          },
          pendingCount: {
            $sum: {
              $cond: [
                {
                  $in: [
                    "$status",
                    [
                      SecurityDepositStatus.PENDING,
                      SecurityDepositStatus.PARTIALLY_COLLECTED,
                    ],
                  ],
                },
                1,
                0,
              ],
            },
          },
          heldCount: {
            $sum: {
              $cond: [{ $gt: [heldLiabilityExpression, 0] }, 1, 0],
            },
          },
          reconciliationCount: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: [{ $ifNull: ["$invoiceId", null] }, null] },
                    {
                      $eq: ["$accountingSyncStatus", "reconciliation_required"],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ];
    const [summary] = await SecurityDeposit.aggregate(summaryPipeline);

    return createSuccessResponse(
      {
        deposits,
        summary: summary || {
          totalDeposits: 0,
          totalHeld: 0,
          totalRefunded: 0,
          legacyReportedRefunded: 0,
          pendingCount: 0,
          heldCount: 0,
          reconciliationCount: 0,
        },
      },
      undefined,
      {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// POST /api/security-deposits - Create a security deposit record
// ============================================================================
export const POST = withPermissionAndDB("financial_management")(async (
  _user: any,
  request: NextRequest,
) => {
  try {
    const body = await request.json();
    const { leaseId } = body;

    if (typeof leaseId !== "string" || !Types.ObjectId.isValid(leaseId)) {
      return createErrorResponse("A valid lease ID is required", 400);
    }

    try {
      await securityDepositAccountingService.ensureTrackerForLease(leaseId);
    } catch (error) {
      const errorText = error instanceof Error ? error.message : String(error);
      if (errorText.includes("no canonical security-deposit invoice")) {
        return createErrorResponse(errorText, 409);
      }
      throw error;
    }

    const populated = await SecurityDeposit.findOne({
      leaseId: new Types.ObjectId(leaseId),
      deletedAt: null,
    })
      .populate("tenantId", "firstName lastName email")
      .populate("propertyId", "name")
      .populate(
        "invoiceId",
        "invoiceNumber status totalAmount amountPaid balanceRemaining",
      )
      .lean();

    return createSuccessResponse(
      populated,
      "Security deposit linked to its canonical invoice",
    );
  } catch (error) {
    return handleApiError(error);
  }
});
