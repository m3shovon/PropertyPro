/**
 * PropertyPro - Audit Statistics API
 * GET /api/audit/stats - Aggregate audit log statistics for the dashboard
 */

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  createSuccessResponse,
  withPermissionAndDB,
} from "@/lib/api-utils";
import AuditLog, { AuditCategory } from "@/models/AuditLog";

export const GET = withPermissionAndDB("audit_logs")(
  async (_user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const startDate = searchParams.get("startDate")
        ? new Date(searchParams.get("startDate")!)
        : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); // 30 days ago
      const endDate = searchParams.get("endDate")
        ? new Date(searchParams.get("endDate")!)
        : new Date();

      const dateFilter = {
        timestamp: {
          $gte: startDate,
          $lte: endDate,
        },
      };

      const [
        totalLogs,
        categoryStats,
        actionStats,
        severityStats,
        dailyStats,
        topUsers,
        securityEvents,
      ] = await Promise.all([
        AuditLog.countDocuments(dateFilter),

        AuditLog.aggregate([
          { $match: dateFilter },
          { $group: { _id: "$category", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),

        AuditLog.aggregate([
          { $match: dateFilter },
          { $group: { _id: "$action", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 10 },
        ]),

        AuditLog.aggregate([
          { $match: dateFilter },
          { $group: { _id: "$severity", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
        ]),

        AuditLog.aggregate([
          { $match: dateFilter },
          {
            $group: {
              _id: {
                $dateToString: { format: "%Y-%m-%d", date: "$timestamp" },
              },
              count: { $sum: 1 },
            },
          },
          { $sort: { _id: 1 } },
        ]),

        AuditLog.aggregate([
          { $match: { ...dateFilter, userId: { $exists: true } } },
          { $group: { _id: "$userId", count: { $sum: 1 } } },
          { $sort: { count: -1 } },
          { $limit: 10 },
          {
            $lookup: {
              from: "users",
              localField: "_id",
              foreignField: "_id",
              as: "user",
            },
          },
          { $unwind: "$user" },
          {
            $project: {
              count: 1,
              name: { $concat: ["$user.firstName", " ", "$user.lastName"] },
              email: "$user.email",
            },
          },
        ]),

        AuditLog.countDocuments({
          ...dateFilter,
          category: AuditCategory.SECURITY,
        }),
      ]);

      return createSuccessResponse({
        summary: {
          totalLogs,
          securityEvents,
          dateRange: { startDate, endDate },
        },
        breakdown: {
          categories: categoryStats,
          actions: actionStats,
          severity: severityStats,
        },
        trends: {
          daily: dailyStats,
        },
        topUsers,
      });
    } catch (error) {
      console.error("Failed to fetch audit statistics:", error);
      return createErrorResponse("Failed to fetch audit statistics", 500);
    }
  }
);
