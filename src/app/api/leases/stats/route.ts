/**
 * PropertyPro - Lease Statistics API Route
 * Get lease statistics and metrics
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { Lease } from "@/models";
import { UserRole, LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withAccessAndDB,
} from "@/lib/api-utils";
import { LEASE_READ_ACCESS } from "@/lib/lease-access";

// ============================================================================
// GET /api/leases/stats - Get lease statistics
// ============================================================================

export const GET = withAccessAndDB(LEASE_READ_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );
    const startOfNextMonth = new Date(
      now.getFullYear(),
      now.getMonth() + 1,
      1
    );
    const daysFromNow = (days: number) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      return d;
    };
    const day14 = daysFromNow(14);
    const day30 = daysFromNow(30);
    const day60 = daysFromNow(60);
    const day90 = daysFromNow(90);
    // Build base query based on user role
    let baseQuery: any = { deletedAt: null, archivedAt: null };

    // Role-based filtering for single company architecture
    if (user.isTenant) {
      // For tenant users, filter leases by their user ID directly
      baseQuery.tenantId = user.id;
    }
    // Admin and Manager can see all company leases - no filtering needed

    // Get total count by status
    const [
      total,
      active,
      draft,
      pending,
      pendingSignature,
      expired,
      terminated,
      expiringThisMonth,
      expiring30,
      expiring60,
      expiring90,
      renewalReady,
    ] = await Promise.all([
      Lease.countDocuments(baseQuery),
      Lease.countDocuments({ ...baseQuery, status: LeaseStatus.ACTIVE }),
      Lease.countDocuments({ ...baseQuery, status: LeaseStatus.DRAFT }),
      Lease.countDocuments({ ...baseQuery, status: LeaseStatus.PENDING }),
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.PENDING_SIGNATURE,
      }),
      Lease.countDocuments({ ...baseQuery, status: LeaseStatus.EXPIRED }),
      Lease.countDocuments({ ...baseQuery, status: LeaseStatus.TERMINATED }),
      // Count leases expiring this month
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.ACTIVE,
        endDate: {
          $gte: startOfToday,
          $lt: startOfNextMonth,
        },
      }),
      // Rolling expiring windows for the "Expiring Leases" page cards
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.ACTIVE,
        endDate: { $gte: startOfToday, $lte: day30 },
      }),
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.ACTIVE,
        endDate: { $gte: startOfToday, $lte: day60 },
      }),
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.ACTIVE,
        endDate: { $gte: startOfToday, $lte: day90 },
      }),
      // Renewal-ready: expiring within 90 days but with at least 14 days of
      // runway left to complete a renewal.
      Lease.countDocuments({
        ...baseQuery,
        status: LeaseStatus.ACTIVE,
        endDate: { $gte: day14, $lte: day90 },
      }),
    ]);

    // Sum of monthly rent across ALL active leases, computed in the database.
    // aggregate() bypasses Mongoose casting, so the tenant scope needs an
    // explicit ObjectId.
    const rentMatch: any = {
      ...baseQuery,
      status: LeaseStatus.ACTIVE,
    };
    if (rentMatch.tenantId) {
      rentMatch.tenantId = new Types.ObjectId(String(rentMatch.tenantId));
    }
    const [rentResult] = await Lease.aggregate([
      { $match: rentMatch },
      {
        $group: {
          _id: null,
          totalMonthlyRent: { $sum: { $ifNull: ["$terms.rentAmount", 0] } },
        },
      },
    ]);

    const stats = {
      total,
      active,
      draft,
      pending,
      pendingSignature,
      expired,
      terminated,
      expiringThisMonth,
      expiring30,
      expiring60,
      expiring90,
      renewalReady,
      totalMonthlyRent: rentResult?.totalMonthlyRent ?? 0,
    };

    return createSuccessResponse(stats, "Lease statistics retrieved successfully");
  } catch (error) {
    return handleApiError(error);
  }
  }
);
