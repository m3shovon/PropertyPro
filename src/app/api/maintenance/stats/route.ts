/**
 * PropertyPro - Maintenance summary counters
 *
 * The maintenance dashboard shows counts across the WHOLE collection while the
 * table beneath it shows one page. The page used to derive both from the same
 * array — it walked every page of /api/maintenance into the browser, so the
 * cards silently described only the rows that had been loaded and re-described
 * themselves whenever a filter changed.
 *
 * These are computed in the database in a single pass, so the list can
 * paginate server-side and still show true totals.
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { MaintenanceRequest } from "@/models";
import { MaintenancePriority, MaintenanceStatus, UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withAccessAndDB,
} from "@/lib/api-utils";
import { OVERDUE_SLA_DAYS } from "@/lib/maintenance/overdue";

// Mirrors GET /api/maintenance, so whoever can read the list can read its
// counters — and, just as importantly, sees counters over the same rows.
const MAINTENANCE_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "maintenance_view",
    "maintenance_management",
    "maintenance_assign",
    "work_orders",
    "maintenance_history",
  ],
  match: "any" as const,
};

const DAY_MS = 24 * 60 * 60 * 1000;

export const GET = withAccessAndDB(MAINTENANCE_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    _request: NextRequest,
    context?: { tenantIdentityIds?: Types.ObjectId[] }
  ) => {
    try {
      const now = Date.now();

      // A tenant reaches this route too (the read permission is not staff-only),
      // and an unscoped aggregation would hand them company-wide counts for
      // requests that are not theirs.
      const scope: Record<string, unknown> = { deletedAt: null };
      if (user.isTenant) {
        const tenantIds = context?.tenantIdentityIds?.length
          ? context.tenantIdentityIds
          : [new Types.ObjectId(user.id)];
        scope.tenantId = { $in: tenantIds };
      }

      // One cutoff per priority: a request is overdue when it was created
      // before its priority's cutoff and has not reached a terminal status.
      // Expressing it as fixed dates keeps the whole thing a single $switch
      // over indexed fields rather than per-document date arithmetic.
      const cutoffs = Object.fromEntries(
        Object.entries(OVERDUE_SLA_DAYS).map(([priority, days]) => [
          priority,
          new Date(now - days * DAY_MS),
        ])
      ) as Record<MaintenancePriority, Date>;

      const openStatuses = [
        MaintenanceStatus.SUBMITTED,
        MaintenanceStatus.ASSIGNED,
        MaintenanceStatus.IN_PROGRESS,
      ];

      // The model's pre-find hook excludes soft-deleted rows, but aggregate()
      // does NOT run that middleware — the match stage has to say so itself.
      const [row] = await MaintenanceRequest.aggregate([
        { $match: scope },
        {
          $addFields: {
            __isOpen: { $in: ["$status", openStatuses] },
            __overdueCutoff: {
              $switch: {
                branches: Object.entries(cutoffs).map(([priority, cutoff]) => ({
                  case: { $eq: ["$priority", priority] },
                  then: cutoff,
                })),
                default: null,
              },
            },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            submitted: {
              $sum: {
                $cond: [
                  { $eq: ["$status", MaintenanceStatus.SUBMITTED] },
                  1,
                  0,
                ],
              },
            },
            assigned: {
              $sum: {
                $cond: [{ $eq: ["$status", MaintenanceStatus.ASSIGNED] }, 1, 0],
              },
            },
            inProgress: {
              $sum: {
                $cond: [
                  { $eq: ["$status", MaintenanceStatus.IN_PROGRESS] },
                  1,
                  0,
                ],
              },
            },
            completed: {
              $sum: {
                $cond: [{ $eq: ["$status", MaintenanceStatus.COMPLETED] }, 1, 0],
              },
            },
            cancelled: {
              $sum: {
                $cond: [{ $eq: ["$status", MaintenanceStatus.CANCELLED] }, 1, 0],
              },
            },
            open: { $sum: { $cond: ["$__isOpen", 1, 0] } },
            unassigned: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$__isOpen",
                      { $eq: [{ $ifNull: ["$assignedTo", null] }, null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            emergency: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$__isOpen",
                      { $eq: ["$priority", MaintenancePriority.EMERGENCY] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            overdue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      "$__isOpen",
                      { $ne: ["$__overdueCutoff", null] },
                      { $lt: ["$createdAt", "$__overdueCutoff"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ]);

      // An empty collection produces no group at all, not a zeroed one.
      return createSuccessResponse(
        row ?? {
          total: 0,
          submitted: 0,
          assigned: 0,
          inProgress: 0,
          completed: 0,
          cancelled: 0,
          open: 0,
          unassigned: 0,
          emergency: 0,
          overdue: 0,
        },
        "Maintenance stats retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
