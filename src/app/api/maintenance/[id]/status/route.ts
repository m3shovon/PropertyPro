/**
 * PropertyPro - Maintenance Request Status Update API
 * Handle status changes for maintenance requests with role-based permissions
 *
 * The rules themselves live in lib/maintenance — PATCH /api/maintenance/[id]
 * accepts the same actions and has to behave identically.
 */

import { NextRequest } from "next/server";
import { MaintenanceRequest } from "@/models";
import { UserRole, MaintenanceStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  isValidObjectId,
  withAccessAndDB,
} from "@/lib/api-utils";
import {
  applyMaintenanceStatusAction,
  idOf,
} from "@/lib/maintenance/status-service";

const MAINTENANCE_STATUS_READ_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: [
    "maintenance_view",
    "maintenance_management",
    "maintenance_assign",
    "work_orders",
  ],
  match: "any" as const,
};

const MAINTENANCE_STATUS_WRITE_ACCESS = {
  roles: [UserRole.TENANT],
  permissions: ["maintenance_management", "maintenance_assign", "work_orders"],
  match: "any" as const,
};

// ============================================================================
// PATCH /api/maintenance/[id]/status - Update maintenance request status
// ============================================================================

export const PATCH = withAccessAndDB(MAINTENANCE_STATUS_WRITE_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const result = await applyMaintenanceStatusAction(user, id, body);
      if (!result.ok) {
        return createErrorResponse(result.error, result.status);
      }

      // The updated request IS the payload. It used to be nested one level
      // deeper (`data.data.status`), so every caller reading `data.status` —
      // including the list page's optimistic row update — silently got
      // undefined and never refreshed the row it had just changed.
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

// ============================================================================
// GET /api/maintenance/[id]/status - Get status history
// ============================================================================

export const GET = withAccessAndDB(MAINTENANCE_STATUS_READ_ACCESS)(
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
        .populate("assignedTo", "firstName lastName email")
        .populate("tenantId", "firstName lastName email phone avatar")
        .populate("propertyId", "name address");

      if (!maintenanceRequest) {
        return createErrorResponse("Maintenance request not found", 404);
      }

      if (user.isTenant && idOf(maintenanceRequest.tenantId) !== user.id) {
        return createErrorResponse(
          "You can only view your own maintenance requests",
          403
        );
      }

      const assignee = maintenanceRequest.assignedTo as any;
      const assigneeName =
        `${assignee?.firstName || ""} ${assignee?.lastName || ""}`.trim() ||
        "Unknown";

      const statusHistory = [
        {
          status: MaintenanceStatus.SUBMITTED,
          timestamp: maintenanceRequest.createdAt,
          user: "System",
          action: "Request submitted",
        },
      ];

      if (maintenanceRequest.assignedTo) {
        statusHistory.push({
          status: MaintenanceStatus.ASSIGNED,
          timestamp: maintenanceRequest.updatedAt,
          user: assigneeName,
          action: "Request assigned",
        });
      }

      // `in_progress` is not a state a request stays in once completed, so
      // deriving the entry from the CURRENT status dropped the "work started"
      // step from the history of every request that had finished.
      if (
        maintenanceRequest.status === MaintenanceStatus.IN_PROGRESS ||
        maintenanceRequest.status === MaintenanceStatus.COMPLETED
      ) {
        statusHistory.push({
          status: MaintenanceStatus.IN_PROGRESS,
          timestamp: maintenanceRequest.updatedAt,
          user: assigneeName,
          action: "Work started",
        });
      }

      if (
        maintenanceRequest.status === MaintenanceStatus.COMPLETED &&
        maintenanceRequest.completedDate
      ) {
        statusHistory.push({
          status: MaintenanceStatus.COMPLETED,
          timestamp: maintenanceRequest.completedDate,
          user: assigneeName,
          action: "Work completed",
        });
      }

      if (maintenanceRequest.status === MaintenanceStatus.CANCELLED) {
        statusHistory.push({
          status: MaintenanceStatus.CANCELLED,
          timestamp: maintenanceRequest.updatedAt,
          user: "System",
          action: "Request cancelled",
        });
      }

      return createSuccessResponse({
        request: maintenanceRequest,
        statusHistory,
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
