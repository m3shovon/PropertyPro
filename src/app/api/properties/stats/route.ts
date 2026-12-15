/**
 * PropertyPro - Property Portfolio Statistics API
 * Portfolio-wide property/unit counts for dashboard stat tiles. The list page
 * is server-paginated, so page items must never be the source of these
 * numbers — they only see one page at a time.
 */

export const dynamic = "force-dynamic";

import { Property } from "@/models";
import { PropertyStatus } from "@/types";
import { calculatePropertyStatusFromUnits } from "@/lib/leases/lifecycle-algorithms";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";

interface StatusCountRow {
  _id?: string;
  count: number;
  rentSum?: number;
}

/** One property's stored status alongside the unit statuses it rolls up from. */
interface PropertyStatusRow {
  status?: PropertyStatus;
  unitStatuses?: Array<string | undefined>;
}

function countFor(rows: StatusCountRow[], status: PropertyStatus): number {
  return rows.find((row) => row._id === status)?.count ?? 0;
}

export const GET = withPermissionAndDB("property_view")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      // Aggregations bypass the soft-delete query middleware, so the
      // deletedAt filter must be explicit here.
      const [facets] = await Property.aggregate([
        { $match: { deletedAt: null } },
        {
          $facet: {
            // Statuses, not counts: the tiles derive each property's status the
            // same way the list rows do — through the shared roll-up below —
            // rather than trusting the stored field. Grouping on `$status` made
            // this the one surface in the app that could disagree with every
            // other, and it disagreed silently.
            propertyStatuses: [
              { $project: { _id: 0, status: 1, unitStatuses: "$units.status" } },
            ],
            unitsByStatus: [
              { $unwind: "$units" },
              {
                $group: {
                  _id: "$units.status",
                  count: { $sum: 1 },
                  rentSum: { $sum: { $ifNull: ["$units.rentAmount", 0] } },
                },
              },
            ],
          },
        },
      ]);

      const propertyStatuses: PropertyStatusRow[] =
        facets?.propertyStatuses ?? [];
      const unitsByStatus: StatusCountRow[] = facets?.unitsByStatus ?? [];

      // Same truth table as the model method, the list route and the public
      // site; the stored status is only the fallback for a property with no
      // units to roll up, exactly as `calculatePropertyStatus` treats it.
      const byStatus: StatusCountRow[] = Object.entries(
        propertyStatuses.reduce<Record<string, number>>((counts, row) => {
          const status = calculatePropertyStatusFromUnits(
            row.unitStatuses ?? [],
            row.status ?? PropertyStatus.AVAILABLE
          );
          counts[status] = (counts[status] ?? 0) + 1;
          return counts;
        }, {})
      ).map(([_id, count]) => ({ _id, count }));

      const total = byStatus.reduce((sum, row) => sum + row.count, 0);
      const totalUnits = unitsByStatus.reduce((sum, row) => sum + row.count, 0);
      const totalRentRoll = unitsByStatus.reduce(
        (sum, row) => sum + (row.rentSum ?? 0),
        0
      );

      return createSuccessResponse(
        {
          total,
          available: countFor(byStatus, PropertyStatus.AVAILABLE),
          occupied: countFor(byStatus, PropertyStatus.OCCUPIED),
          maintenance: countFor(byStatus, PropertyStatus.MAINTENANCE),
          unavailable: countFor(byStatus, PropertyStatus.UNAVAILABLE),
          totalUnits,
          availableUnits: countFor(unitsByStatus, PropertyStatus.AVAILABLE),
          occupiedUnits: countFor(unitsByStatus, PropertyStatus.OCCUPIED),
          maintenanceUnits: countFor(unitsByStatus, PropertyStatus.MAINTENANCE),
          unavailableUnits: countFor(unitsByStatus, PropertyStatus.UNAVAILABLE),
          // Monthly income actually secured by occupied units.
          totalRevenue:
            unitsByStatus.find((row) => row._id === PropertyStatus.OCCUPIED)
              ?.rentSum ?? 0,
          averageRent: totalUnits > 0 ? Math.round(totalRentRoll / totalUnits) : 0,
        },
        "Property statistics retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
