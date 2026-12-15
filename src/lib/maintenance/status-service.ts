/**
 * PropertyPro - Maintenance status action service
 *
 * Two endpoints accept status actions for a maintenance request: PATCH
 * /api/maintenance/[id] (used by the detail page) and PATCH
 * /api/maintenance/[id]/status (used by the list page's row menu). They were
 * separate implementations with different permission checks, different
 * transition rules, and only one of them synchronised unit status — so which
 * screen an operator happened to be on decided whether "complete" was allowed
 * and whether the unit came back out of maintenance afterwards.
 *
 * Both now call this.
 */

import { MaintenanceRequest, User } from "@/models";
import { MaintenanceStatus } from "@/types";
import { isValidObjectId } from "@/lib/api-utils";
import { hasAnyPermission } from "@/lib/role-utils";
import { resolveAccessProfile } from "@/lib/server-permissions";
import { isMaintenanceAssignableRole } from "@/lib/model-access";
import {
  appendMaintenanceNote,
  checkTransition,
  noteAuthorName,
  normalizeMaintenanceAction,
  type MaintenanceAction,
} from "@/lib/maintenance/status-transitions";

const MAINTENANCE_HANDLER_PERMISSIONS = [
  "maintenance_management",
  "maintenance_assign",
  "work_orders",
];

const MAINTENANCE_MANAGER_PERMISSIONS = [
  "maintenance_management",
  "maintenance_assign",
];

export function canHandleMaintenance(profile: {
  isCompanyStaff: boolean;
  permissions: string[];
}) {
  return (
    profile.isCompanyStaff &&
    hasAnyPermission(profile.permissions, MAINTENANCE_HANDLER_PERMISSIONS)
  );
}

/** Comparable id whether the path was populated or left as a raw ObjectId. */
export function idOf(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  const candidate = (value as { _id?: unknown })._id ?? value;
  return candidate ? String(candidate) : null;
}

export interface StatusActionUser {
  id: string;
  isCompanyStaff: boolean;
  isTenant: boolean;
  permissions: string[];
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}

export interface StatusActionPayload {
  action: unknown;
  assignedTo?: unknown;
  actualCost?: unknown;
  notes?: unknown;
}

export type StatusActionResult =
  | {
      ok: true;
      action: MaintenanceAction;
      request: any;
      previousStatus: MaintenanceStatus;
      syncWarning?: string;
    }
  | { ok: false; error: string; status: number };

const PERMISSION_DENIED_REASON: Record<MaintenanceAction, string> = {
  assign: "Only authorized staff can assign maintenance requests",
  reassign: "Only authorized staff can reassign maintenance requests",
  start: "You can only start work on requests assigned to you",
  complete: "You can only complete requests assigned to you",
  cancel: "Only authorized staff or request owners can cancel requests",
};

export async function applyMaintenanceStatusAction(
  user: StatusActionUser,
  requestId: string,
  payload: StatusActionPayload
): Promise<StatusActionResult> {
  if (!isValidObjectId(requestId)) {
    return { ok: false, error: "Invalid maintenance request ID", status: 400 };
  }

  const action = normalizeMaintenanceAction(payload.action);
  if (!action) {
    return {
      ok: false,
      error: payload.action ? "Invalid action specified" : "Action is required",
      status: 400,
    };
  }

  const maintenanceRequest = await MaintenanceRequest.findById(requestId)
    .populate("assignedTo", "firstName lastName email")
    .populate("tenantId", "firstName lastName email phone avatar")
    .populate("propertyId", "name address");

  if (!maintenanceRequest) {
    return { ok: false, error: "Maintenance request not found", status: 404 };
  }

  const canManage =
    user.isCompanyStaff &&
    hasAnyPermission(user.permissions, MAINTENANCE_MANAGER_PERMISSIONS);
  const canWork = canHandleMaintenance(user);
  const isAssignedToUser = idOf(maintenanceRequest.assignedTo) === user.id;
  const isRequestOwner =
    user.isTenant && idOf(maintenanceRequest.tenantId) === user.id;

  // A tenant may only ever act on their own request, whatever the action.
  if (user.isTenant && !isRequestOwner) {
    return {
      ok: false,
      error: "You can only modify your own maintenance requests",
      status: 403,
    };
  }

  const permitted: Record<MaintenanceAction, boolean> = {
    assign: canManage,
    reassign: canManage,
    start: canWork && (isAssignedToUser || canManage),
    complete: canWork && (isAssignedToUser || canManage),
    cancel: canManage || isRequestOwner,
  };

  if (!permitted[action]) {
    return {
      ok: false,
      error: PERMISSION_DENIED_REASON[action],
      status: 403,
    };
  }

  const previousStatus = maintenanceRequest.status as MaintenanceStatus;
  const transition = checkTransition(action, previousStatus);
  if (!transition.allowed) {
    return { ok: false, error: transition.reason!, status: 400 };
  }

  if (action === "assign" || action === "reassign") {
    const assignedTo = payload.assignedTo;
    if (!assignedTo || typeof assignedTo !== "string") {
      return { ok: false, error: "Assigned user ID is required", status: 400 };
    }
    if (!isValidObjectId(assignedTo)) {
      return { ok: false, error: "Invalid assigned user ID", status: 400 };
    }

    const assignedUser = await User.findById(assignedTo);
    if (!assignedUser || !assignedUser.isActive) {
      return { ok: false, error: "Assigned user not found", status: 404 };
    }

    const assignedUserAccess = await resolveAccessProfile(assignedUser.role);
    if (
      !canHandleMaintenance(assignedUserAccess) ||
      !(await isMaintenanceAssignableRole(assignedUser.role))
    ) {
      return {
        ok: false,
        error: "Can only assign to active maintenance staff",
        status: 400,
      };
    }

    maintenanceRequest.assignedTo = assignedTo as any;
  }

  if (action === "complete") {
    maintenanceRequest.completedDate = new Date();

    // `undefined` means "not supplied"; 0 is a real cost and a truthiness
    // check used to throw it away.
    const { actualCost } = payload;
    if (actualCost !== undefined && actualCost !== null && actualCost !== "") {
      const cost = Number(actualCost);
      if (!Number.isFinite(cost) || cost < 0) {
        return { ok: false, error: "Invalid actual cost", status: 400 };
      }
      maintenanceRequest.actualCost = cost;
    }
  }

  maintenanceRequest.status = transition.nextStatus!;

  if (typeof payload.notes === "string" && payload.notes.trim()) {
    maintenanceRequest.notes = appendMaintenanceNote(
      maintenanceRequest.notes,
      payload.notes,
      {
        authorName: noteAuthorName(user),
        label:
          action === "complete"
            ? "Completion"
            : action.charAt(0).toUpperCase() + action.slice(1),
      }
    );
  }

  await maintenanceRequest.save();

  let syncWarning: string | undefined;
  if (maintenanceRequest.propertyId && maintenanceRequest.unitId) {
    try {
      const { propertyStatusSynchronizer } = await import(
        "@/lib/services/property-status-sync.service"
      );

      await propertyStatusSynchronizer.syncAfterMaintenanceStatusChange(
        idOf(maintenanceRequest.propertyId)!,
        maintenanceRequest._id.toString(),
        maintenanceRequest.unitId.toString(),
        previousStatus,
        maintenanceRequest.status,
        {
          triggeredBy: `maintenance-api:${user.id}`,
          logChanges: true,
        }
      );
    } catch (syncError) {
      syncWarning =
        syncError instanceof Error
          ? syncError.message
          : "Property status synchronization failed";
    }
  }

  const updatedRequest = await MaintenanceRequest.findById(requestId)
    .populate("propertyId", "name address type")
    .populate("tenantId", "firstName lastName email phone avatar")
    .populate("assignedTo", "firstName lastName email role");

  return {
    ok: true,
    action,
    request: updatedRequest,
    previousStatus,
    syncWarning,
  };
}
