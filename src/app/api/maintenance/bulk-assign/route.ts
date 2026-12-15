/**
 * PropertyPro - Bulk Assign Maintenance Requests API
 * API endpoint for bulk assignment of maintenance requests
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { MaintenanceRequest, User } from "@/models";
import { MaintenanceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import { z } from "zod";
import { isMaintenanceAssignableRole } from "@/lib/model-access";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { canHandleMaintenance } from "@/lib/maintenance/status-service";
import {
  appendMaintenanceNote,
  checkTransition,
  noteAuthorName,
  MAX_NOTE_LENGTH,
} from "@/lib/maintenance/status-transitions";

// Validation schema for bulk assign request
const bulkAssignSchema = z.object({
  requestIds: z.array(z.string()).min(1, "At least one request ID is required"),
  assigneeId: z.string().min(1, "Assignee ID is required"),
  notes: z.string().max(MAX_NOTE_LENGTH, "Note too long").optional(),
});

// ============================================================================
// POST /api/maintenance/bulk-assign - Bulk assign maintenance requests
// ============================================================================

export const POST = withPermissionAndDB([
  "maintenance_assign",
  "maintenance_management",
])(async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const body = await request.json();
    const validatedData = bulkAssignSchema.parse(body);
    const { assigneeId, notes } = validatedData;

    // Duplicate ids in the payload made the length comparison below report
    // "some requests were not found" for a perfectly valid selection.
    const requestIds = Array.from(new Set(validatedData.requestIds));

    const invalidIds = requestIds.filter((id) => !isValidObjectId(id));
    if (invalidIds.length > 0) {
      return createErrorResponse(
        `Invalid request IDs: ${invalidIds.join(", ")}`,
        400
      );
    }

    if (!isValidObjectId(assigneeId)) {
      return createErrorResponse("Invalid assignee ID", 400);
    }

    const assignee = await User.findById(assigneeId);
    if (!assignee) {
      return createErrorResponse("Assignee not found", 404);
    }
    if (!assignee.isActive) {
      return createErrorResponse("Cannot assign to a deactivated user", 400);
    }

    // Being company staff is not the same as being able to take maintenance
    // work; the single-request endpoint enforces the narrower rule and this
    // one has to agree with it, or bulk becomes a way around it.
    const assigneeAccess = await resolveAccessProfile(assignee.role);
    if (
      !canHandleMaintenance(assigneeAccess) ||
      !(await isMaintenanceAssignableRole(assignee.role))
    ) {
      return createErrorResponse(
        "Assignee must be active maintenance staff",
        400
      );
    }

    const requests = await MaintenanceRequest.find({
      _id: { $in: requestIds },
      deletedAt: null,
    });

    if (requests.length === 0) {
      return createErrorResponse("No valid requests found", 404);
    }

    if (requests.length !== requestIds.length) {
      return createErrorResponse("Some requests were not found", 400);
    }

    // Bulk used to be a hole in the state machine: completed and cancelled
    // requests were dragged back to `assigned` along with everything else.
    const blocked = requests.filter(
      (item: any) => !checkTransition("assign", item.status).allowed
    );
    if (blocked.length > 0) {
      return createErrorResponse(
        `${blocked.length} of ${requests.length} selected requests are completed or cancelled and cannot be assigned`,
        409
      );
    }

    const authorName = noteAuthorName(user);

    // `notes` is a String on the schema — the previous `$push` made MongoDB
    // reject the whole update ("the field 'notes' must be an array"), so every
    // bulk assignment that carried a note failed outright. Appending is
    // per-document text, so it cannot be expressed as one updateMany.
    if (notes?.trim()) {
      await Promise.all(
        requests.map((item: any) => {
          item.assignedTo = assigneeId;
          item.status = MaintenanceStatus.ASSIGNED;
          item.notes = appendMaintenanceNote(item.notes, notes, {
            authorName,
            label: "Assignment",
          });
          return item.save();
        })
      );

      return createSuccessResponse({
        message: `Successfully assigned ${requests.length} requests`,
        assignedCount: requests.length,
        assigneeName: `${assignee.firstName} ${assignee.lastName}`,
      });
    }

    const result = await MaintenanceRequest.updateMany(
      { _id: { $in: requests.map((item: any) => item._id) } },
      {
        $set: {
          assignedTo: assigneeId,
          status: MaintenanceStatus.ASSIGNED,
        },
      },
      { runValidators: true }
    );

    return createSuccessResponse({
      message: `Successfully assigned ${result.modifiedCount} requests`,
      assignedCount: result.modifiedCount,
      assigneeName: `${assignee.firstName} ${assignee.lastName}`,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return createErrorResponse(
        `Validation error: ${error.errors.map((e) => e.message).join(", ")}`,
        400
      );
    }

    // Raw `error.message` in a 500 leaks driver and schema internals; the
    // shared handler classifies known errors and redacts the rest.
    return handleApiError(error, "Failed to assign requests");
  }
});
