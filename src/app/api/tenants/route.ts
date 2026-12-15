/**
 * PropertyPro - Tenants API Routes
 * CRUD operations for tenant management
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import connectDB from "@/lib/mongodb";
import { Lease, User } from "@/models";
import { LeaseStatus, UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  parsePaginationParams,
  paginateQuery,
  parseRequestBody,
} from "@/lib/api-utils";
import { buildTenantServerBaseQuery } from "@/lib/tenant-query.server";
import {
  userSchema,
  paginationSchema,
  validateSchema,
} from "@/lib/validations";
import { z } from "zod";
import { tenantIdentityDAL } from "@/lib/dal/tenant-identity.dal";
import { getLeaseDerivedStatusViolation } from "@/lib/tenants/status-guard";

// Schema for tenants listing filters (extends pagination with status)
const tenantFilterSchema = paginationSchema.extend({
  status: z
    .enum([
      "pending",
      "approved",
      "active",
      "inactive",
      "moved_out",
      "terminated",
      "under_review",
      "application_submitted",
    ])
    .optional(),
  propertyId: z.string().optional(),
});

async function addActiveLeaseMetadata(tenants: any[]) {
  if (!Array.isArray(tenants) || tenants.length === 0) {
    return [];
  }

  const tenantIds = tenants.map((tenant) => tenant._id).filter(Boolean);
  if (tenantIds.length === 0) {
    return tenants.map((tenant) => ({
      ...tenant,
      hasActiveLease: false,
      activeLeaseCount: 0,
    }));
  }

  const activeLeaseCounts = await Lease.aggregate([
    {
      $match: {
        tenantId: { $in: tenantIds },
        status: LeaseStatus.ACTIVE,
        deletedAt: null,
      },
    },
    {
      $group: {
        _id: "$tenantId",
        count: { $sum: 1 },
      },
    },
  ]);

  const countByTenantId = new Map(
    activeLeaseCounts.map((item) => [item._id.toString(), item.count])
  );

  return tenants.map((tenant) => {
    const activeLeaseCount = countByTenantId.get(tenant._id.toString()) || 0;

    return {
      ...tenant,
      hasActiveLease: activeLeaseCount > 0,
      activeLeaseCount,
    };
  });
}

// ============================================================================
// GET /api/tenants - Get all tenants with pagination and filtering
// ============================================================================

export const GET = withPermissionAndDB("tenant_view")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const paginationParams = parsePaginationParams(searchParams);

      // Parse filter parameters
      const filterParams = {
        ...paginationParams,
        status: searchParams.get("status") || undefined,
        propertyId: searchParams.get("propertyId") || undefined,
      };

      // Validate filter parameters (use tenant-specific filter schema)
      const validation = validateSchema(tenantFilterSchema, filterParams);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const filters = validation.data;

      // Build query based on user role and filters. The base selection is
      // shared with GET /api/tenants/summary so the stat cards above the table
      // always count exactly the population the table lists.
      let query: any = await buildTenantServerBaseQuery();

      // Apply filters - support both legacy and new status filtering
      if (filters.status) {
        switch (filters.status) {
          case "pending":
            // Legacy support: map to new status system
            query.$or = [
              { tenantStatus: "application_submitted" },
              { tenantStatus: "under_review" },
            ];
            break;
          case "approved":
            query.tenantStatus = "approved";
            break;
          case "active":
            query.tenantStatus = "active";
            break;
          case "inactive":
            query.tenantStatus = "inactive";
            break;
          case "moved_out":
            query.tenantStatus = "moved_out";
            break;
          case "terminated":
            query.tenantStatus = "terminated";
            break;
          case "under_review":
            query.tenantStatus = "under_review";
            break;
          case "application_submitted":
            query.tenantStatus = "application_submitted";
            break;
          default:
            // If it's a direct tenant status, use it
            if (
              [
                "application_submitted",
                "under_review",
                "approved",
                "active",
                "inactive",
                "moved_out",
                "terminated",
              ].includes(filters.status)
            ) {
              query.tenantStatus = filters.status;
            }
            break;
        }
      }

      // Search across the User name/email fields (paginateQuery's built-in
      // search only covers name/description).
      // IMPORTANT: Don't overwrite $or if it exists (from status filtering).
      const { search } = filters;
      if (search) {
        const searchCondition = {
          $or: [
            { firstName: { $regex: search, $options: "i" } },
            { lastName: { $regex: search, $options: "i" } },
            { email: { $regex: search, $options: "i" } },
          ],
        };

        if (query.$or) {
          // If $or already exists (from status filter), combine with $and
          query.$and = [
            { $or: query.$or }, // Keep the status filter
            searchCondition,
          ];
          delete query.$or; // Remove the old $or since we're using $and now
        } else {
          // No existing $or, safe to add search $or
          query.$or = searchCondition.$or;
        }
      }

      // NOTE: limit is clamped to 100 by parsePaginationParams/schema, so
      // there is no unpaginated "show all" path — callers needing the full
      // list must walk pages (see fetchAllPages).
      const result = await paginateQuery(User, query, filters);

      // No need to populate since we're fetching users directly
      const populatedData = await addActiveLeaseMetadata(result.data);

      return createSuccessResponse(
        populatedData,
        "Tenants retrieved successfully",
        result.pagination
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// POST /api/tenants - Create a new tenant
// ============================================================================

export const POST = withPermissionAndDB("tenant_create")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Transform and prepare tenant data
      const tenantData = {
        ...body,
        role: UserRole.TENANT, // Ensure tenant role
        // Transform date strings to Date objects
        dateOfBirth: body.dateOfBirth ? new Date(body.dateOfBirth) : undefined,
        moveInDate: body.moveInDate ? new Date(body.moveInDate) : undefined,
        applicationDate: new Date(), // Set current date as application date
        // Set default tenant status if not provided
        tenantStatus: body.tenantStatus || "application_submitted",
        // Transform employment info dates
        // Leave startDate unset when it wasn't supplied. Defaulting it to now
        // invented an employment start date that nobody entered.
        employmentInfo:
          body.employmentInfo?.employer
            ? {
                ...body.employmentInfo,
                startDate: body.employmentInfo.startDate
                  ? new Date(body.employmentInfo.startDate)
                  : undefined,
              }
            : undefined,
      };

      // Validate the transformed data
      const validation = validateSchema(userSchema, tenantData);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const userData = validation.data;

      // Check if user with this email already exists
      const existingUser = await User.findOne({ email: userData.email });
      if (existingUser) {
        return createErrorResponse("User with this email already exists", 409);
      }

      const result = await tenantIdentityDAL.createTenant(userData);

      return createSuccessResponse(
        result.data,
        "Tenant created successfully",
        undefined
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/tenants - Bulk update tenants (admin only)
// ============================================================================

export const PUT = withPermissionAndDB(["tenant_edit", "bulk_operations"], {
  requireAllPermissions: true,
})(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Insufficient permissions", 403);
      }

    const { success, data: body, error } = await parseRequestBody(request);
    if (!success) {
      return createErrorResponse(error!, 400);
    }

    const { tenantIds, updates } = body;

    if (!Array.isArray(tenantIds) || tenantIds.length === 0) {
      return createErrorResponse("Tenant IDs array is required", 400);
    }

    if (!updates || typeof updates !== "object") {
      return createErrorResponse("Updates object is required", 400);
    }

    // Remove fields that shouldn't be bulk updated
    const allowedUpdates = { ...updates };
    delete allowedUpdates._id;
    delete allowedUpdates.userId;
    delete allowedUpdates.createdAt;
    delete allowedUpdates.updatedAt;

    const targetStatus =
      typeof allowedUpdates.tenantStatus === "string"
        ? allowedUpdates.tenantStatus
        : null;
    delete allowedUpdates.tenantStatus;

    const tenants = targetStatus
      ? await User.find({ _id: { $in: tenantIds }, deletedAt: null })
      : [];
    if (targetStatus && tenants.length !== tenantIds.length) {
      return createErrorResponse("One or more tenants were not found", 404);
    }

    if (targetStatus) {
      const activeTenantIds = new Set(
        (
          await Lease.find({
            tenantId: { $in: tenantIds },
            status: LeaseStatus.ACTIVE,
            deletedAt: null,
          })
            .select("tenantId")
            .lean()
        ).map((lease) => lease.tenantId.toString())
      );

      for (const tenant of tenants) {
        const violation = getLeaseDerivedStatusViolation(
          targetStatus,
          activeTenantIds.has(tenant._id.toString())
        );
        if (violation) return createErrorResponse(violation, 409);
      }
    }

    let modifiedCount = 0;
    for (const tenantId of tenantIds) {
      if (targetStatus) {
        const tenant = tenants.find(
          (candidate) => candidate._id.toString() === tenantId
        );
        if (!tenant) return createErrorResponse("Tenant not found", 404);
        await tenant.changeStatus(
          targetStatus,
          user.id,
          "Bulk status update by administrator"
        );
      }
      if (Object.keys(allowedUpdates).length > 0) {
        await tenantIdentityDAL.updateTenant(tenantId, allowedUpdates);
      }
      modifiedCount += 1;
    }

    return createSuccessResponse(
      {
        matchedCount: modifiedCount,
        modifiedCount,
      },
      `${modifiedCount} tenants updated successfully`
    );
  } catch (error) {
    return handleApiError(error);
  }
  }
);

// ============================================================================
// DELETE /api/tenants - Bulk delete tenants (admin only)
// ============================================================================

export const DELETE = withPermissionAndDB(
  ["tenant_delete", "bulk_operations"],
  {
    requireAllPermissions: true,
  }
)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Insufficient permissions", 403);
      }

    const { searchParams } = new URL(request.url);
    const tenantIds = searchParams.get("ids")?.split(",") || [];

    if (tenantIds.length === 0) {
      return createErrorResponse("Tenant IDs are required", 400);
    }

    // Check for active leases
    const activeLeases = await Lease.find({
      tenantId: { $in: tenantIds },
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    });

    if (activeLeases.length > 0) {
      return createErrorResponse(
        "Cannot delete tenants with active leases. Please terminate leases first.",
        409
      );
    }

    let deletedCount = 0;
    for (const tenantId of tenantIds) {
      await tenantIdentityDAL.softDeleteTenant(tenantId);
      deletedCount += 1;
    }

    return createSuccessResponse(
      {
        deletedCount,
      },
      `${deletedCount} tenants deleted successfully`
    );
  } catch (error) {
    return handleApiError(error);
  }
  }
);
