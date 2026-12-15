/**
 * PropertyPro - Available Units API Route
 * Get available units for a specific property
 */

import { NextRequest } from "next/server";
import { Property } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import {
  getReservedUnitKeys,
  unitReservationKey,
} from "@/lib/leases/unit-availability";

// ============================================================================
// GET /api/properties/[id]/units/available - Get available units for property
// ============================================================================

export const GET = withPermissionAndDB("property_view")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid property ID", 400);
      }

      // Find the property
      const property = await Property.findById(id);
      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      const { searchParams } = new URL(request.url);
      const startValue = searchParams.get("startDate");
      const endValue = searchParams.get("endDate");
      let period: { startDate: Date; endDate: Date } | undefined;
      if (startValue || endValue) {
        const startDate = new Date(startValue ?? "");
        const endDate = new Date(endValue ?? "");
        if (
          !startValue ||
          !endValue ||
          Number.isNaN(startDate.getTime()) ||
          Number.isNaN(endDate.getTime()) ||
          endDate < startDate
        ) {
          return createErrorResponse(
            "Valid startDate and endDate are required together",
            400
          );
        }
        period = { startDate, endDate };
      }
      const reservedUnitKeys = await getReservedUnitKeys([property._id], period);

      // Physical availability alone is insufficient: pending and signed-future
      // leases reserve their unit even though its occupancy remains available.
      const availableUnits = property.units.filter(
        (unit: any) =>
          unit.status?.toLowerCase() === "available" &&
          !reservedUnitKeys.has(unitReservationKey(property._id, unit._id))
      );

      return createSuccessResponse(
        availableUnits,
        "Available units retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
