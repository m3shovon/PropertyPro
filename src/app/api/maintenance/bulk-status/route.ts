/**
 * PropertyPro - Bulk Status Update Maintenance Requests API
 * API endpoint for bulk status updates of maintenance requests
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { MaintenanceRequest } from "@/models";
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
import {
  appendMaintenanceNote,
  checkTransition,
  noteAuthorName,
  MAX_NOTE_LENGTH,
  type MaintenanceAction,
} from "@/lib/maintenance/status-transitions";

// Validation schema for bulk status update request
const bulkStatusSchema = z.object({
  requestIds: z.array(z.string()).min(1, "At least one request ID is required"),
  status: z.nativeEnum(MaintenanceStatus),
  notes: z.string().max(MAX_NOTE_LENGTH, "Note too long").optional(),
});

/**
 * The bulk endpoint is addressed by target status, the transition rules by
 * action. `submitted` is not reachable by any action — a request cannot be
 * un-assigned back to the queue in bulk.
 */
const ACTION_FOR_STATUS: Partial<Record<MaintenanceStatus, MaintenanceAction>> =
  {
    [MaintenanceStatus.ASSIGNED]: "assign",
    [MaintenanceStatus.IN_PROGRESS]: "start",
    [MaintenanceStatus.COMPLETED]: "complete",
    [MaintenanceStatus.CANCELLED]: "cancel",
  };

// ============================================================================
// POST /api/maintenance/bulk-status - Bulk update maintenance request status
// ============================================================================

export const POST = withPermissionAndDB([
  "maintenance_management",
  "maintenance_assign",
  "work_orders",
])(async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const body = await request.json();
    const validatedData = bulkStatusSchema.parse(body);
    const { status, notes } = validatedData;

    // Duplicates would otherwise inflate the reported count.
    const requestIds = Array.from(new Set(validatedData.requestIds));

    const invalidIds = requestIds.filter((id) => !isValidObjectId(id));
    if (invalidIds.length > 0) {
      return createErrorResponse(
        `Invalid request IDs: ${invalidIds.join(", ")}`,
        400
      );
    }

    const action = ACTION_FOR_STATUS[status];
    if (!action) {
      return createErrorResponse(
        `Requests cannot be bulk-moved to "${status}"`,
        400
      );
    }

    // Bulk assignment needs an assignee, which this endpoint does not take —
    // /api/maintenance/bulk-assign is the endpoint for that.
    if (status === MaintenanceStatus.ASSIGNED) {
      return createErrorResponse(
        "Use /api/maintenance/bulk-assign to assign requests",
        400
      );
    }

    const requests = await MaintenanceRequest.find({
      _id: { $in: requestIds },
      deletedAt: null,
    });

    if (requests.length === 0) {
      return createErrorResponse(
        "No valid requests found or insufficient permissions",
        404
      );
    }

    // Without this, a bulk update happily moved cancelled requests into
    // `in_progress` and completed ones back out of completion — every rule the
    // single-request endpoints enforce was bypassed by selecting two rows.
    const blocked = requests.filter(
      (item: any) => !checkTransition(action, item.status).allowed
    );
    if (blocked.length > 0) {
      const reason =
        checkTransition(action, (blocked[0] as any).status).reason ??
        "invalid transition";
      return createErrorResponse(
        `${blocked.length} of ${requests.length} selected requests cannot be moved to "${status}": ${reason}`,
        409
      );
    }

    const affectedProperties = new Set<string>();
    for (const item of requests as any[]) {
      if (item.propertyId && item.unitId) {
        affectedProperties.add(item.propertyId.toString());
      }
    }

    let updatedCount = 0;

    if (notes?.trim()) {
      // `notes` is a String on the schema, so the previous `$push` made
      // MongoDB reject the update outright ("the field 'notes' must be an
      // array"). Text appends are per-document and cannot be one updateMany.
      const authorName = noteAuthorName(user);
      await Promise.all(
        (requests as any[]).map((item) => {
          item.status = status;
          if (status === MaintenanceStatus.COMPLETED) {
            item.completedDate = new Date();
          }
          item.notes = appendMaintenanceNote(item.notes, notes, {
            authorName,
            label: status === MaintenanceStatus.COMPLETED ? "Completion" : undefined,
          });
          return item.save();
        })
      );
      updatedCount = requests.length;
    } else {
      const update: Record<string, unknown> = { status };
      if (status === MaintenanceStatus.COMPLETED) {
        // The field is `completedDate`. Writing `completedAt` set nothing at
        // all under strict mode, so bulk-completed requests had no completion
        // timestamp and reported no time-to-completion.
        update.completedDate = new Date();
      }

      const result = await MaintenanceRequest.updateMany(
        { _id: { $in: (requests as any[]).map((item) => item._id) } },
        { $set: update },
        { runValidators: true }
      );
      updatedCount = result.modifiedCount;
    }

    // Trigger property status synchronization for affected properties
    let syncWarning: string | null = null;
    if (affectedProperties.size > 0) {
      try {
        const { propertyStatusSynchronizer } = await import(
          "@/lib/services/property-status-sync.service"
        );

        await propertyStatusSynchronizer.syncMultipleProperties(
          Array.from(affectedProperties),
          {
            triggeredBy: `bulk-maintenance-update:${user.id}`,
            logChanges: true,
          }
        );
      } catch (syncError) {
        syncWarning =
          syncError instanceof Error
            ? syncError.message
            : "Property synchronization skipped";
      }
    }

    return createSuccessResponse(
      {
        message: `Successfully updated ${updatedCount} requests to ${status}`,
        updatedCount,
        newStatus: status,
        warning: syncWarning || undefined,
      },
      "Bulk maintenance status update completed"
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return createErrorResponse(
        `Validation error: ${error.errors.map((e) => e.message).join(", ")}`,
        400
      );
    }

    return handleApiError(error, "Failed to update request status");
  }
});
