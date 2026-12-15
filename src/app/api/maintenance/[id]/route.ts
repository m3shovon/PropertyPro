/**
 * PropertyPro - Individual Maintenance Request API Routes
 * CRUD operations for individual maintenance requests
 */

import { NextRequest } from "next/server";
import { MaintenanceRequest, Property, User } from "@/models";
import { UserRole, MaintenanceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  isValidObjectId,
  withAccessAndDB,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { maintenanceRequestSchema, validateSchema } from "@/lib/validations";
import { isMaintenanceAssignableRole } from "@/lib/model-access";
import {
  applyMaintenanceStatusAction,
  idOf,
} from "@/lib/maintenance/status-service";
import {
  appendMaintenanceNote,
  isTerminalStatus,
  noteAuthorName,
} from "@/lib/maintenance/status-transitions";

const MAINTENANCE_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "maintenance_view",
    "maintenance_management",
    "maintenance_assign",
    "work_orders",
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
// GET /api/maintenance/[id] - Get a specific maintenance request
// ============================================================================

export const GET = withAccessAndDB(MAINTENANCE_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid maintenance request ID", 400);
      }

      const maintenanceRequest = await MaintenanceRequest.findById(id)
        .populate(
          "propertyId",
          "name address type ownerId managerId isMultiUnit units"
        )
        .populate("tenantId", "firstName lastName email phone avatar")
        .populate("assignedTo", "firstName lastName email phone avatar");

      if (!maintenanceRequest) {
        return createErrorResponse("Maintenance request not found", 404);
      }

      // `tenantId._id` throws if the referenced user was removed and the
      // populate resolved to null — a 500 where a 403/200 belongs.
      if (user.isTenant && idOf(maintenanceRequest.tenantId) !== user.id) {
        return createErrorResponse(
          "You can only view your own maintenance requests",
          403
        );
      }

      const requestObj = (maintenanceRequest.toObject
        ? maintenanceRequest.toObject()
        : maintenanceRequest) as any;

      let unit = null;
      if (requestObj.unitId && requestObj.propertyId?.units) {
        unit = requestObj.propertyId.units.find(
          (embeddedUnit: any) =>
            embeddedUnit._id.toString() === requestObj.unitId.toString()
        );
      }

      return createSuccessResponse(
        {
          ...requestObj,
          property: requestObj.propertyId,
          unit,
          tenant: requestObj.tenantId
            ? {
                user: requestObj.tenantId,
              }
            : null,
        },
        "Maintenance request retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/maintenance/[id] - Update a maintenance request
// ============================================================================

export const PUT = withAccessAndDB(MAINTENANCE_WRITE_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid maintenance request ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const maintenanceRequest = await MaintenanceRequest.findById(id);
      if (!maintenanceRequest) {
        return createErrorResponse("Maintenance request not found", 404);
      }

      // A completed or cancelled request is a record of what happened. The
      // tenant path already refused to edit completed ones; staff could still
      // rewrite the title, cost and schedule of a closed request from the edit
      // form, which the detail page's hidden Edit button implied was blocked.
      if (isTerminalStatus(maintenanceRequest.status)) {
        return createErrorResponse(
          `Cannot update a ${maintenanceRequest.status} maintenance request`,
          409
        );
      }

      if (user.isTenant) {
        if (idOf(maintenanceRequest.tenantId) !== user.id) {
          return createErrorResponse(
            "You can only update your own maintenance requests",
            403
          );
        }
      } else if (user.isManager && !user.isAdmin) {
        if (
          maintenanceRequest.assignedTo &&
          !maintenanceRequest.assignedTo.equals(user.id)
        ) {
          return createErrorResponse(
            "You can only update requests assigned to you",
            403
          );
        }
      }

      const updateSchema = maintenanceRequestSchema.partial();
      const validation = validateSchema(updateSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const updateData = validation.data;

      if (user.isTenant) {
        const restrictedFields = [
          "propertyId",
          "unitId",
          "tenantId",
          "assignedTo",
          "status",
          "estimatedCost",
          "actualCost",
          "scheduledDate",
          "completedDate",
        ] as const;

        restrictedFields.forEach((field) => {
          delete (updateData as Record<string, unknown>)[field];
        });
      }

      if (user.isManager && !user.isAdmin) {
        delete updateData.propertyId;
        delete updateData.tenantId;
        delete updateData.priority;
      }

      // Re-pointing a request at a different property has to re-validate the
      // unit, exactly as creation does; otherwise the edit form could attach a
      // unit belonging to some other property.
      const nextPropertyId =
        (updateData.propertyId as string | undefined) ??
        idOf(maintenanceRequest.propertyId)!;
      const nextUnitId =
        updateData.unitId !== undefined
          ? (updateData.unitId as string | undefined)
          : maintenanceRequest.unitId?.toString();

      if (nextUnitId) {
        const property = await Property.findById(nextPropertyId).select(
          "units"
        );
        if (!property) {
          return createErrorResponse("Property not found", 404);
        }
        const unitExists = property.units?.some(
          (unit: any) => unit._id.toString() === nextUnitId
        );
        if (!unitExists) {
          return createErrorResponse(
            "Unit not found in the specified property",
            404
          );
        }
      }

      const previousAssignee = idOf(maintenanceRequest.assignedTo);
      // An empty string is the form's way of saying "unassigned". Leaving it in
      // `updateData` would hand Mongoose "" for an ObjectId path and throw a
      // cast error, so the clearing is applied explicitly below instead.
      const clearingAssignee =
        updateData.assignedTo !== undefined && !updateData.assignedTo;
      if (clearingAssignee) {
        delete updateData.assignedTo;
      }

      const nextAssignee = clearingAssignee
        ? null
        : updateData.assignedTo !== undefined
          ? (updateData.assignedTo as string)
          : previousAssignee;

      if (nextAssignee && nextAssignee !== previousAssignee) {
        if (!isValidObjectId(nextAssignee)) {
          return createErrorResponse("Invalid assignee ID", 400);
        }

        const assignedUser = await User.findById(nextAssignee);
        if (!assignedUser || !assignedUser.isActive) {
          return createErrorResponse("Assigned user not found", 404);
        }
        if (!(await isMaintenanceAssignableRole(assignedUser.role))) {
          return createErrorResponse(
            "User cannot be assigned maintenance requests",
            400
          );
        }
      }

      Object.assign(maintenanceRequest, updateData);

      // Picking a technician in the edit form is an assignment. It used to
      // write `assignedTo` and leave the request sitting in `submitted`, where
      // the transition rules refuse to start work — the assignment had to be
      // repeated through the status endpoint before it took effect.
      if (
        nextAssignee &&
        nextAssignee !== previousAssignee &&
        maintenanceRequest.status === MaintenanceStatus.SUBMITTED
      ) {
        maintenanceRequest.status = MaintenanceStatus.ASSIGNED;
      }

      // Clearing the technician returns the request to the unassigned queue
      // rather than leaving it marked `assigned` with nobody on it. Choosing
      // "Unassigned" in the edit form previously did nothing at all.
      if (clearingAssignee && previousAssignee) {
        maintenanceRequest.assignedTo = undefined;
        if (maintenanceRequest.status === MaintenanceStatus.ASSIGNED) {
          maintenanceRequest.status = MaintenanceStatus.SUBMITTED;
        }
      }

      await maintenanceRequest.save();

      await maintenanceRequest.populate([
        { path: "propertyId", select: "name address type" },
        { path: "tenantId", select: "firstName lastName email phone" },
        { path: "assignedTo", select: "firstName lastName email phone" },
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
        "Maintenance request updated successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/maintenance/[id] - Delete a maintenance request (soft delete)
// ============================================================================

export const DELETE = withPermissionAndDB([
  "maintenance_management",
  "maintenance_assign",
  "work_orders",
])(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid maintenance request ID", 400);
      }

      const maintenanceRequest = await MaintenanceRequest.findById(id);
      if (!maintenanceRequest) {
        return createErrorResponse("Maintenance request not found", 404);
      }

      if (maintenanceRequest.status === MaintenanceStatus.COMPLETED) {
        return createErrorResponse(
          "Cannot delete completed maintenance request.",
          409
        );
      }

      maintenanceRequest.deletedAt = new Date();
      await maintenanceRequest.save();

      return createSuccessResponse(
        { id: maintenanceRequest._id },
        "Maintenance request deleted successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PATCH /api/maintenance/[id] - Partial update (status change, assignment, etc.)
// ============================================================================

export const PATCH = withAccessAndDB(MAINTENANCE_WRITE_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid maintenance request ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const { action } = body;

      // `addNote` is the one action here that is not a status change.
      if (action === "addNote") {
        const maintenanceRequest = await MaintenanceRequest.findById(id);
        if (!maintenanceRequest) {
          return createErrorResponse("Maintenance request not found", 404);
        }

        if (user.isTenant && idOf(maintenanceRequest.tenantId) !== user.id) {
          return createErrorResponse(
            "You can only modify your own maintenance requests",
            403
          );
        }

        if (typeof body.note !== "string" || !body.note.trim()) {
          return createErrorResponse("Note content is required", 400);
        }

        // The old concatenation was unbounded against a 1000-character schema
        // cap, so a busy request eventually rejected every further save.
        maintenanceRequest.notes = appendMaintenanceNote(
          maintenanceRequest.notes,
          body.note,
          { authorName: noteAuthorName(user) }
        );
        await maintenanceRequest.save();

        return createSuccessResponse(
          maintenanceRequest,
          "Maintenance request addNote completed successfully"
        );
      }

      // Every status action goes through the same service as
      // /api/maintenance/[id]/status. This route used to apply no transition
      // rules at all — it would complete a request that had never been started
      // and skipped unit-status synchronisation entirely.
      const result = await applyMaintenanceStatusAction(user, id, body);
      if (!result.ok) {
        return createErrorResponse(result.error, result.status);
      }

      return createSuccessResponse(
        {
          ...(result.request?.toObject?.() ?? result.request ?? {}),
          warning: result.syncWarning,
        },
        `Maintenance request ${result.action} completed successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
