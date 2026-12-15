/**
 * PropertyPro - Maintenance Requests API Routes
 * CRUD operations for maintenance request management
 */

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { Lease, MaintenanceRequest, Property, User } from "@/models";
import { UserRole, MaintenancePriority, MaintenanceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  createPaginationInfo,
  handleApiError,
  isValidObjectId,
  parsePaginationParams,
  paginateQuery,
  parseRequestBody,
  withAccessAndDB,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  maintenanceRequestSchema,
  paginationSchema,
  validateSchema,
} from "@/lib/validations";
import { escapeRegex } from "@/lib/tenant-query";
import { buildOverdueConditions, OPEN_STATUSES } from "@/lib/maintenance/overdue";
import {
  isMaintenanceAssignableRole,
  isTenantAccessRole,
} from "@/lib/model-access";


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

const MAINTENANCE_WRITE_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "maintenance_create",
    "maintenance_management",
    "maintenance_assign",
    "work_orders",
  ],
  match: "any" as const,
};

// ============================================================================
// GET /api/maintenance - Get all maintenance requests with pagination and filtering
// ============================================================================

/** Fields the list may be sorted by. Anything else is attacker-controlled. */
const SORTABLE_FIELDS = new Set([
  "createdAt",
  "updatedAt",
  "title",
  "status",
  "priority",
  "category",
  "scheduledDate",
  "completedDate",
  "estimatedCost",
  "actualCost",
]);

/** Severity order, which is NOT the alphabetical order of the enum values. */
const PRIORITY_RANK: Record<MaintenancePriority, number> = {
  [MaintenancePriority.EMERGENCY]: 4,
  [MaintenancePriority.HIGH]: 3,
  [MaintenancePriority.MEDIUM]: 2,
  [MaintenancePriority.LOW]: 1,
};

/**
 * Sorting by priority through a plain `find().sort({priority: -1})` orders the
 * stored strings — "medium" above "high", "low" above "emergency" — which is
 * exactly backwards from what "sort by priority, descending" means to an
 * operator. Ranking has to happen in the pipeline.
 */
async function paginateByPriority(
  query: Record<string, unknown>,
  params: { page?: number; limit?: number; sortOrder?: "asc" | "desc" }
) {
  const page = params.page ?? 1;
  const limit = params.limit ?? 12;
  const direction = params.sortOrder === "asc" ? 1 : -1;

  const [result] = await MaintenanceRequest.aggregate([
    // aggregate() does not run the model's pre-find soft-delete hook, so the
    // match stage has to exclude deleted rows itself.
    { $match: { ...query, deletedAt: null } },
    {
      $addFields: {
        __priorityRank: {
          $switch: {
            branches: Object.entries(PRIORITY_RANK).map(([priority, rank]) => ({
              case: { $eq: ["$priority", priority] },
              then: rank,
            })),
            default: 0,
          },
        },
      },
    },
    // `createdAt` breaks ties so paging is stable — without it two rows of the
    // same priority can swap places between page requests and one of them is
    // then never shown.
    { $sort: { __priorityRank: direction, createdAt: -1, _id: -1 } },
    {
      $facet: {
        rows: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          { $project: { __priorityRank: 0 } },
        ],
        count: [{ $count: "total" }],
      },
    },
  ]);

  const total = result?.count?.[0]?.total ?? 0;
  return {
    data: (result?.rows ?? []) as any[],
    pagination: createPaginationInfo(page, limit, total),
  };
}

export const GET = withAccessAndDB(MAINTENANCE_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    context?: { tenantIdentityIds?: Types.ObjectId[] }
  ) => {
    try {
      const { searchParams } = new URL(request.url);
      const paginationParams = parsePaginationParams(searchParams);

      const validation = validateSchema(paginationSchema, paginationParams);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      // `sortBy` lands straight in a Mongo sort object; an unrecognised field
      // silently sorted by nothing and returned an arbitrary page order.
      if (
        paginationParams.sortBy &&
        !SORTABLE_FIELDS.has(paginationParams.sortBy)
      ) {
        return createErrorResponse(
          `Cannot sort by "${paginationParams.sortBy}"`,
          400
        );
      }

      const filters = {
        status: searchParams.get("status") || undefined,
        priority: searchParams.get("priority") || undefined,
        category: searchParams.get("category") || undefined,
        propertyId: searchParams.get("propertyId") || undefined,
        unitId: searchParams.get("unitId") || undefined,
        tenantId: searchParams.get("tenantId") || undefined,
        assignedTo: searchParams.get("assignedTo") || undefined,
        emergency: searchParams.get("emergency") === "true",
        overdue: searchParams.get("overdue") === "true",
        openOnly: searchParams.get("openOnly") === "true",
        createdWithin: searchParams.get("createdWithin") || undefined,
      };

      const query: Record<string, unknown> = {};
      // Conditions that must all hold. Collected here rather than assigned onto
      // `query` one by one, because several of them want `$or`/`status` and the
      // previous version had them overwriting each other — selecting a status
      // AND `overdue=true` silently dropped the status.
      const andConditions: Record<string, unknown>[] = [];

      if (user.isTenant) {
        // A tenant may hold more than one identity id (User + Tenant profile);
        // pinning to `user.id` alone hid requests filed under the other one.
        const tenantIds = context?.tenantIdentityIds?.length
          ? context.tenantIdentityIds
          : [new Types.ObjectId(user.id)];
        query.tenantId = { $in: tenantIds };
      } else if (filters.tenantId) {
        if (!isValidObjectId(filters.tenantId)) {
          return createErrorResponse("Invalid tenant ID filter", 400);
        }
        query.tenantId = filters.tenantId;
      }

      if (filters.status) {
        if (
          !Object.values(MaintenanceStatus).includes(
            filters.status as MaintenanceStatus
          )
        ) {
          return createErrorResponse("Invalid status filter", 400);
        }
        andConditions.push({ status: filters.status });
      }
      if (filters.priority) {
        if (
          !Object.values(MaintenancePriority).includes(
            filters.priority as MaintenancePriority
          )
        ) {
          return createErrorResponse("Invalid priority filter", 400);
        }
        query.priority = filters.priority;
      }
      if (filters.category) {
        query.category = filters.category;
      }
      if (filters.propertyId) {
        if (!isValidObjectId(filters.propertyId)) {
          return createErrorResponse("Invalid property ID filter", 400);
        }
        query.propertyId = filters.propertyId;
      }
      if (filters.unitId) {
        if (!isValidObjectId(filters.unitId)) {
          return createErrorResponse("Invalid unit ID filter", 400);
        }
        query.unitId = filters.unitId;
      }

      // "unassigned" is a first-class choice in the UI, and there is no id that
      // expresses it — matching on the literal string produced a cast error.
      if (filters.assignedTo === "UNASSIGNED") {
        query.assignedTo = null;
      } else if (filters.assignedTo === "ASSIGNED") {
        query.assignedTo = { $ne: null };
      } else if (filters.assignedTo) {
        if (!isValidObjectId(filters.assignedTo)) {
          return createErrorResponse("Invalid assignee filter", 400);
        }
        query.assignedTo = filters.assignedTo;
      }

      if (filters.emergency) {
        query.priority = MaintenancePriority.EMERGENCY;
      }

      // Restricts to requests that can still be acted on. The "Emergency" and
      // "Overdue" counters mean open requests, so a link from one of those
      // cards has to be able to ask for the same thing.
      if (filters.openOnly) {
        andConditions.push({ status: { $in: OPEN_STATUSES } });
      }

      if (filters.overdue) {
        andConditions.push(...buildOverdueConditions());
      }

      // Relative date window. The list page offered today/week/month and then
      // compared against filter values it never sent, so the control did
      // nothing at all; it is a server-side range now.
      if (filters.createdWithin && filters.createdWithin !== "ALL_DATES") {
        const now = new Date();
        const since = new Date(now);
        switch (filters.createdWithin) {
          case "TODAY":
            since.setHours(0, 0, 0, 0);
            break;
          case "THIS_WEEK":
            since.setDate(since.getDate() - 7);
            break;
          case "THIS_MONTH":
            since.setDate(since.getDate() - 30);
            break;
          default:
            return createErrorResponse("Invalid date filter", 400);
        }
        andConditions.push({ createdAt: { $gte: since } });
      }

      // Free-text search. Operators type request titles, property names and
      // people's names; paginateQuery's built-in search only covers
      // `name`/`description`, and MaintenanceRequest has neither `name` nor a
      // populated property name to match on. Resolving the term to id sets
      // first keeps this a plain find() with two extra indexed lookups.
      //
      // Consumed here rather than passed through, so paginateQuery does not
      // layer a second $or on top of this one.
      const { search, ...queryParams } = paginationParams;
      if (search?.trim()) {
        const term = escapeRegex(search.trim());
        const pattern = { $regex: term, $options: "i" };

        const [matchingProperties, matchingUsers] = await Promise.all([
          Property.find({ name: pattern }).select("_id").lean(),
          User.find({
            $or: [
              { firstName: pattern },
              { lastName: pattern },
              { email: pattern },
            ],
          })
            .select("_id")
            .lean(),
        ]);

        const propertyIds = matchingProperties.map((row: any) => row._id);
        const userIds = matchingUsers.map((row: any) => row._id);

        const searchConditions: Record<string, unknown>[] = [
          { title: pattern },
          { description: pattern },
          { category: pattern },
        ];
        if (propertyIds.length) {
          searchConditions.push({ propertyId: { $in: propertyIds } });
        }
        // A tenant's own list must not widen back out to other tenants just
        // because their name matched, so the tenant clause is only added for
        // staff — `query.tenantId` already pins the tenant case.
        if (userIds.length) {
          searchConditions.push({ assignedTo: { $in: userIds } });
          if (!user.isTenant) {
            searchConditions.push({ tenantId: { $in: userIds } });
          }
        }

        andConditions.push({ $or: searchConditions });
      }

      if (andConditions.length) {
        query.$and = andConditions;
      }

      const result =
        queryParams.sortBy === "priority"
          ? await paginateByPriority(query, queryParams)
          : await paginateQuery(MaintenanceRequest, query, queryParams);

      const populatedData = await MaintenanceRequest.populate(result.data, [
        {
          path: "propertyId",
          select: "name address type isMultiUnit units",
          options: { lean: true },
        },
        {
          path: "tenantId",
          select: "firstName lastName email phone tenantStatus",
          options: { lean: true },
        },
        {
          path: "assignedTo",
          select: "firstName lastName email phone",
          options: { lean: true },
        },
      ]);

      const transformedData = (populatedData as unknown as any[]).map(
        (requestItem: any) => {
          const requestObj = requestItem.toObject
          ? requestItem.toObject()
          : requestItem;

          let unit = null;
          if (requestObj.unitId && requestObj.propertyId?.units) {
            unit = requestObj.propertyId.units.find(
              (embeddedUnit: any) =>
                embeddedUnit._id.toString() === requestObj.unitId.toString()
            );
          }

          return {
            ...requestObj,
            property: requestObj.propertyId,
            unit,
            tenant: requestObj.tenantId
              ? {
                  user: requestObj.tenantId || {},
                }
              : null,
          };
        }
      );

      return createSuccessResponse(
        transformedData,
        "Maintenance requests retrieved successfully",
        result.pagination
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// POST /api/maintenance - Create a new maintenance request
// ============================================================================

export const POST = withAccessAndDB(MAINTENANCE_WRITE_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const validation = validateSchema(maintenanceRequestSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const maintenanceData = validation.data;

      // Cast errors on a bad id surface as a 500 from the model layer; these
      // are user input and belong in a 400.
      for (const [label, value] of [
        ["property", maintenanceData.propertyId],
        ["tenant", maintenanceData.tenantId],
        ["unit", maintenanceData.unitId],
        ["assignee", maintenanceData.assignedTo],
      ] as const) {
        if (value && !isValidObjectId(value)) {
          return createErrorResponse(`Invalid ${label} ID`, 400);
        }
      }

      const property = await Property.findById(maintenanceData.propertyId);
      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      if (maintenanceData.unitId) {
        const unitExists = property.units.some(
          (unit: any) => unit._id.toString() === maintenanceData.unitId
        );
        if (!unitExists) {
          return createErrorResponse(
            "Unit not found in the specified property",
            404
          );
        }
      }

      // Custom roles that grant tenant access are real tenants as far as the
      // model's own pre-save validation is concerned; matching on the literal
      // `tenant` role rejected them here and then the two layers disagreed.
      const tenant = await User.findById(maintenanceData.tenantId).select(
        "role"
      );
      if (!tenant || !(await isTenantAccessRole(tenant.role))) {
        return createErrorResponse("Tenant not found", 404);
      }

      if (user.isTenant && user.id !== maintenanceData.tenantId) {
        return createErrorResponse(
          "You can only create maintenance requests for yourself",
          403
        );
      }

      if (user.isTenant) {
        const activeLease = await Lease.exists({
          tenantId: user.id,
          propertyId: maintenanceData.propertyId,
          ...(maintenanceData.unitId ? { unitId: maintenanceData.unitId } : {}),
          status: "active",
          deletedAt: null,
        });
        if (!activeLease) {
          return createErrorResponse(
            "An active lease for the selected property and unit is required",
            403
          );
        }
      }

      if (maintenanceData.assignedTo) {
        const assignedUser = await User.findById(maintenanceData.assignedTo);
        if (!assignedUser) {
          return createErrorResponse("Assigned user not found", 404);
        }
        if (!assignedUser.isActive) {
          return createErrorResponse(
            "Cannot assign to a deactivated user",
            400
          );
        }

        // Being company staff is not the same as being able to take
        // maintenance work. The model enforces the narrower rule, so checking
        // the wider one here just moved the rejection into a 500 from save().
        if (!(await isMaintenanceAssignableRole(assignedUser.role))) {
          return createErrorResponse(
            "User cannot be assigned maintenance requests",
            400
          );
        }
      }

      const maintenanceRequest = new MaintenanceRequest({
        ...maintenanceData,
        // Creating a request with an assignee already chosen used to land in
        // `submitted`, which the transition rules then refused to start work
        // from — the assignment had to be redone through the status endpoint
        // before anyone could touch it.
        status: maintenanceData.assignedTo
          ? MaintenanceStatus.ASSIGNED
          : MaintenanceStatus.SUBMITTED,
      });
      await maintenanceRequest.save();

      await maintenanceRequest.populate([
        {
          path: "propertyId",
          select: "name address type",
          options: { lean: true },
        },
        {
          path: "tenantId",
          select: "firstName lastName email phone tenantStatus",
          options: { lean: true },
        },
        {
          path: "assignedTo",
          select: "firstName lastName email phone",
          options: { lean: true },
        },
      ]);

      const requestObj = maintenanceRequest.toObject
        ? maintenanceRequest.toObject()
        : maintenanceRequest;

      return createSuccessResponse(
        {
          ...requestObj,
          property: requestObj.propertyId,
          tenant: {
            user: requestObj.tenantId || {},
          },
        },
        "Maintenance request created successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/maintenance - Bulk update maintenance requests
// ============================================================================

export const PUT = withPermissionAndDB(
  ["maintenance_management", "bulk_operations"],
  { requireAllPermissions: true }
)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Forbidden", 403);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const { requestIds, updates } = body;

      if (!Array.isArray(requestIds) || requestIds.length === 0) {
        return createErrorResponse("Request IDs array is required", 400);
      }

      if (!updates || typeof updates !== "object" || Array.isArray(updates)) {
        return createErrorResponse("Updates object is required", 400);
      }

      const ids = Array.from(new Set(requestIds.map(String)));
      const invalidIds = ids.filter((id) => !isValidObjectId(id));
      if (invalidIds.length > 0) {
        return createErrorResponse(
          `Invalid request IDs: ${invalidIds.join(", ")}`,
          400
        );
      }

      // Deny-listing a handful of keys off a caller-supplied object is not a
      // guard: everything not named was writable, including `deletedAt` (which
      // resurrects soft-deleted requests), `status` (which skips every
      // transition rule) and `completedDate`. updateMany also bypasses schema
      // validators and pre-save hooks, so nothing downstream caught it either.
      // Only these fields may be set in bulk, and each is validated.
      const BULK_EDITABLE_FIELDS = [
        "priority",
        "category",
        "scheduledDate",
        "estimatedCost",
      ] as const;

      const bulkUpdateSchema = maintenanceRequestSchema
        .pick({
          priority: true,
          category: true,
          scheduledDate: true,
          estimatedCost: true,
        })
        .partial();

      const rejected = Object.keys(updates).filter(
        (key) => !BULK_EDITABLE_FIELDS.includes(key as any)
      );
      if (rejected.length > 0) {
        return createErrorResponse(
          `These fields cannot be bulk-updated: ${rejected.join(
            ", "
          )}. Use the status endpoints to change status or assignment.`,
          400
        );
      }

      const updateValidation = validateSchema(bulkUpdateSchema, updates);
      if (!updateValidation.success) {
        return createErrorResponse(updateValidation.errors.join(", "), 400);
      }

      const allowedUpdates = updateValidation.data as Record<string, unknown>;
      if (Object.keys(allowedUpdates).length === 0) {
        return createErrorResponse("No updatable fields provided", 400);
      }

      const result = await MaintenanceRequest.updateMany(
        // updateMany does not run the model's pre-find soft-delete hook, so
        // deleted rows were being edited right along with live ones.
        { _id: { $in: ids }, deletedAt: null },
        { $set: allowedUpdates },
        { runValidators: true }
      );

      return createSuccessResponse(
        {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
        },
        `${result.modifiedCount} maintenance requests updated successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/maintenance - Bulk delete maintenance requests
// ============================================================================

export const DELETE = withPermissionAndDB(
  ["maintenance_management", "bulk_operations"],
  { requireAllPermissions: true }
)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse("Forbidden", 403);
      }

      const { searchParams } = new URL(request.url);
      const requestIds = Array.from(
        new Set(
          (searchParams.get("ids")?.split(",") || [])
            .map((id) => id.trim())
            .filter(Boolean)
        )
      );

      if (requestIds.length === 0) {
        return createErrorResponse("Request IDs are required", 400);
      }

      // `?ids=abc` reached Mongo as a cast error and came back as a 500.
      const invalidIds = requestIds.filter((id) => !isValidObjectId(id));
      if (invalidIds.length > 0) {
        return createErrorResponse(
          `Invalid request IDs: ${invalidIds.join(", ")}`,
          400
        );
      }

      const completedRequests = await MaintenanceRequest.find({
        _id: { $in: requestIds },
        status: MaintenanceStatus.COMPLETED,
      });

      if (completedRequests.length > 0) {
        return createErrorResponse(
          "Cannot delete completed maintenance requests.",
          409
        );
      }

      const result = await MaintenanceRequest.updateMany(
        // Without this, already-deleted rows counted toward modifiedCount and
        // had their deletion timestamp rewritten.
        { _id: { $in: requestIds }, deletedAt: null },
        { $set: { deletedAt: new Date() } }
      );

      return createSuccessResponse(
        {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
        },
        `${result.modifiedCount} maintenance requests deleted successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
