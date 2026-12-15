/**
 * PropertyPro - Inspection summary counters
 *
 * The inspections dashboard shows counts across the WHOLE collection while the
 * table beneath it shows one page. Deriving those cards from the page would be
 * wrong, and deriving them from every row (what the page used to do — walk
 * every page of /api/inspections into the browser) does not scale.
 *
 * This computes them in the database in a single pass, so the list page can
 * paginate server-side and still show true totals.
 */

import { NextRequest } from "next/server";
import { Inspection } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";

const INSPECTION_READ_PERMISSIONS = [
  "property_view",
  "property_management",
  "maintenance_view",
  "maintenance_management",
] as const;

export const GET = withPermissionAndDB([...INSPECTION_READ_PERMISSIONS])(
  async (_user: AuthenticatedAccessUser, _request: NextRequest) => {
    try {
      // The model's pre-find hook excludes soft-deleted rows, but aggregate()
      // does NOT run that middleware — the match stage has to say so itself.
      const [row] = await Inspection.aggregate([
        { $match: { deletedAt: null } },
        {
          $group: {
            _id: null,
            scheduled: {
              $sum: { $cond: [{ $eq: ["$status", "scheduled"] }, 1, 0] },
            },
            inProgress: {
              $sum: { $cond: [{ $eq: ["$status", "in_progress"] }, 1, 0] },
            },
            completed: {
              $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] },
            },
            cancelled: {
              $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] },
            },
            total: { $sum: 1 },
            itemsNeedingAttention: {
              $sum: {
                $size: {
                  $filter: {
                    input: { $ifNull: ["$items", []] },
                    as: "item",
                    cond: { $eq: ["$$item.requiresAttention", true] },
                  },
                },
              },
            },
          },
        },
        { $project: { _id: 0 } },
      ]);

      // An empty collection produces no group at all, not a zeroed one.
      return createSuccessResponse(
        row ?? {
          scheduled: 0,
          inProgress: 0,
          completed: 0,
          cancelled: 0,
          total: 0,
          itemsNeedingAttention: 0,
        },
        "Inspection stats retrieved successfully",
      );
    } catch (error) {
      return handleApiError(error);
    }
  },
);
