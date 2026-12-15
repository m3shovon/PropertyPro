/**
 * PropertyPro - Active Leases API Route
 * Get all active leases with pagination and filtering
 */

import { NextRequest } from "next/server";
import { Lease } from "@/models";
import { LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withAccessAndDB,
  parsePaginationParams,
  paginateQuery,
} from "@/lib/api-utils";
import { activeLeaseFilterSchema, validateSchema } from "@/lib/validations";
import { LEASE_READ_ACCESS } from "@/lib/lease-access";
import { buildLeaseSearchClause } from "@/lib/leases/search";

// ============================================================================
// GET /api/leases/active - Get all active leases with pagination and filtering
// ============================================================================

export const GET = withAccessAndDB(LEASE_READ_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
    const { searchParams } = new URL(request.url);
    const paginationParams = parsePaginationParams(searchParams);

    // Parse filter parameters
    const filterParams = {
      ...paginationParams,
      propertyId: searchParams.get("propertyId") || undefined,
      tenantId: searchParams.get("tenantId") || undefined,
      search: searchParams.get("search") || undefined,
    };

    // Validate filter parameters
    const validation = validateSchema(activeLeaseFilterSchema, filterParams);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

      const filters = validation.data;

    // Build query based on user role and filters
    let query: any = {
      status: LeaseStatus.ACTIVE, // Only active leases
      deletedAt: null,
      archivedAt: null,
    };

    // Role-based filtering for single company architecture
    if (user.isTenant) {
      // For tenant users, filter leases by their user ID directly
      query.tenantId = user.id;
    }
    // Admin and Manager can see all company leases - no filtering needed

    // Apply filters
    if (filters.propertyId) query.propertyId = filters.propertyId;
    if (filters.tenantId && !user.isTenant) query.tenantId = filters.tenantId;

    if (filters.search?.trim()) {
      query.$and = [await buildLeaseSearchClause(filters.search)];
    }

    // Execute paginated query
    const result = await paginateQuery(Lease, query, filters);

    // Populate property and tenant information
      const populatedData = (await Lease.populate(result.data as any[], [
      {
        path: "propertyId",
        select:
          "name address type bedrooms bathrooms squareFootage units isMultiUnit totalUnits",
        populate: {
          path: "ownerId",
          select: "firstName lastName email",
        },
      },
      {
        path: "tenantId",
        select:
          "firstName lastName email phone avatar dateOfBirth employmentInfo emergencyContacts creditScore backgroundCheckStatus moveInDate moveOutDate applicationDate tenantStatus",
      },
    ])) as any[];

    // Add unit information after database-level filtering and pagination.
    const validLeases = populatedData
      .map((lease: any) => {
        // Convert to plain object if it's a Mongoose document
        const leaseObj = lease.toObject ? lease.toObject() : lease;

        // Add unit information if property has units
        if (
          leaseObj.propertyId?.units &&
          Array.isArray(leaseObj.propertyId.units)
        ) {
          const unitInfo = leaseObj.propertyId.units.find(
            (unit: any) => unit._id.toString() === leaseObj.unitId?.toString()
          );
          if (unitInfo) {
            // Add unit information as a virtual property
            (leaseObj as any).unit = unitInfo;
          }
        }

        // Return only the lease's selected unit. The complete embedded units
        // array contains other residents' occupancy links and is unnecessary
        // for this tenant-accessible list response.
        if (leaseObj.propertyId) delete leaseObj.propertyId.units;

        return leaseObj;
      });

    return createSuccessResponse(
      {
        data: validLeases,
        pagination: result.pagination,
      },
      "Active leases retrieved successfully"
    );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
