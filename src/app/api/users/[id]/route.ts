/**
 * PropertyPro - Individual User API Routes
 * Handle operations for specific users
 */

import { NextRequest } from "next/server";
import {
  Lease,
  User,
  Property,
  MaintenanceRequest,
  WorkOrder,
  Ticket,
} from "@/models";
import {
  LeaseStatus,
  UserRole,
  MaintenanceStatus,
  WorkOrderStatus,
  TicketStatus,
} from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  isValidObjectId,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { auditService } from "@/lib/audit-service";
import { AuditCategory, AuditAction, AuditSeverity } from "@/models/AuditLog";
import {
  canManageRoles,
  canManageTargetRole,
  canManageTargetUser,
  canViewTargetUser,
} from "@/lib/permissions-manager";
import { resolveAccessProfile } from "@/lib/server-permissions";
import {
  wouldRemoveLastAdmin,
  roleGrantsAdminRecovery,
  LAST_ADMIN_ERROR,
} from "@/lib/admin-safety";
import {
  revokeAllUserSessions,
  setUserPassword,
  validatePasswordStrength,
} from "@/lib/auth-credentials";

// ============================================================================
// GET /api/users/[id] - Get a specific user
// ============================================================================

export const GET = withPermissionAndDB(["user_view", "user_management"])(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid user ID", 400);
      }

      const targetUser = await User.findById(id).select("-password -__v").lean();

      if (!targetUser) {
        return createErrorResponse("User not found", 404);
      }

      const targetAccess = await resolveAccessProfile(targetUser.role);
      if (
        !canViewTargetUser(user, targetAccess, {
          isSelf: targetUser._id.toString() === user.id,
        })
      ) {
        return createErrorResponse("Access denied", 403);
      }

      return createSuccessResponse(targetUser);
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/users/[id] - Update a specific user
// ============================================================================

export const PUT = withPermissionAndDB("user_management")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid user ID", 400);
      }

      const body = await request.json();
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return createErrorResponse("Invalid request body", 400);
      }

      const hasLockChange = Object.prototype.hasOwnProperty.call(
        body,
        "isLocked"
      );

      const targetUser = await User.findById(id);
      if (!targetUser) {
        return createErrorResponse("User not found", 404);
      }

      const targetAccess = await resolveAccessProfile(targetUser.role);
      if (
        !canManageTargetUser(user, targetAccess, {
          isSelf: targetUser._id.toString() === user.id,
        })
      ) {
        return createErrorResponse("Access denied", 403);
      }

      const isSelf = targetUser._id.toString() === user.id;
      const isDeactivating = body.isActive === false;

      // Mirror the DELETE self-guard: an admin cannot lock themselves out by
      // deactivating their own account through the edit form.
      if (isDeactivating && isSelf) {
        return createErrorResponse("You cannot deactivate your own account", 400);
      }

      if (body.role && body.role !== targetUser.role) {
        const targetRoleAccess = await resolveAccessProfile(body.role);
        if (!canManageRoles(user) || !canManageTargetRole(user, targetRoleAccess)) {
          return createErrorResponse("You cannot change user roles", 403);
        }

        // Demoting the final administrator would lock the system out. Gate on
        // whether the destination role can still manage roles (role_management),
        // not the broader isAdmin — a user_management-only role reports isAdmin
        // but cannot recover the system.
        if (
          !roleGrantsAdminRecovery(targetRoleAccess.permissions) &&
          (await wouldRemoveLastAdmin([id]))
        ) {
          return createErrorResponse(LAST_ADMIN_ERROR, 409);
        }
      }

      // Deactivating the final administrator would lock the system out.
      if (isDeactivating && (await wouldRemoveLastAdmin([id]))) {
        return createErrorResponse(LAST_ADMIN_ERROR, 409);
      }

      if (typeof body.email === "string") {
        body.email = body.email.trim().toLowerCase();
        if (body.email && body.email !== targetUser.email) {
          const emailTaken = await User.findOne({
            email: body.email,
            _id: { $ne: id },
          }).select("_id");
          if (emailTaken) {
            return createErrorResponse(
              "User with this email already exists",
              400
            );
          }

          // The old address's verification must not ride along onto an
          // address nobody has confirmed. Clearing emailVerified also makes
          // the model's pre-hook recompute emailVerifiedFlag, which is what
          // Better Auth reads. An explicit emailVerified in the request still
          // wins.
          if (!Object.prototype.hasOwnProperty.call(body, "emailVerified")) {
            body.emailVerified = null;
          }
        }
      }

      // Admins may set a new password; empty/missing means keep the current one.
      let newPassword: string | undefined;
      if (typeof body.password === "string" && body.password.length > 0) {
        const weakness = validatePasswordStrength(body.password);
        if (weakness) {
          return createErrorResponse(weakness, 400);
        }
        newPassword = body.password;
      }

      if (hasLockChange) {
        if (typeof body.isLocked !== "boolean") {
          return createErrorResponse("Account lock state must be boolean", 400);
        }

        if (body.isLocked && id === user.id) {
          return createErrorResponse("You cannot block your own account", 400);
        }

        if (body.isLocked) {
          body.lockedUntil = body.lockedUntil
            ? new Date(body.lockedUntil)
            : null;
        } else {
          body.lockedUntil = null;
          body.failedLoginAttempts = 0;
        }
      } else {
        delete body.lockedUntil;
        delete body.failedLoginAttempts;
      }

      delete body.password;
      delete body._id;
      delete body.__v;
      delete body.createdAt;
      delete body.updatedAt;

    const oldData = {
      firstName: targetUser.firstName,
      lastName: targetUser.lastName,
      email: targetUser.email,
      role: targetUser.role,
      phone: targetUser.phone,
      avatar: targetUser.avatar,
      isActive: targetUser.isActive,
      emailVerified: targetUser.emailVerified,
      failedLoginAttempts: targetUser.failedLoginAttempts ?? 0,
      isLocked: targetUser.isLocked,
      lockedUntil: targetUser.lockedUntil,
    };

    const updatedUser = await User.findByIdAndUpdate(
      id,
      { $set: body },
      { new: true, runValidators: true }
    ).select("-password -__v");

    if (!updatedUser) {
      return createErrorResponse("User not found", 404);
    }

    if (newPassword) {
      // Revokes the target's sessions too: an administrator resetting a
      // password is usually responding to a compromised account.
      await setUserPassword(targetUser._id, newPassword);
    }

    // Blocking or deactivating must end the account's live sessions, not just
    // refuse its next sign-in — the sign-in gate only runs when a session is
    // created, so without this an admin blocking a compromised account would
    // change nothing for the sessions the attacker already holds.
    if ((hasLockChange && body.isLocked === true) || isDeactivating) {
      await revokeAllUserSessions(id);
    }

    const newData = {
      firstName: updatedUser.firstName,
      lastName: updatedUser.lastName,
      email: updatedUser.email,
      role: updatedUser.role,
      phone: updatedUser.phone,
      avatar: updatedUser.avatar,
      isActive: updatedUser.isActive,
      emailVerified: updatedUser.emailVerified,
      failedLoginAttempts: updatedUser.failedLoginAttempts ?? 0,
      isLocked: updatedUser.isLocked,
      lockedUntil: updatedUser.lockedUntil,
    };

      const context = auditService.extractContextFromRequest(request, user);

    await auditService.logEvent(
      {
        category: AuditCategory.USER_MANAGEMENT,
        action: AuditAction.UPDATE,
        severity: AuditSeverity.LOW,
        description: `Updated user: ${updatedUser.firstName} ${updatedUser.lastName}`,
        resourceType: "user",
        resourceId: id,
        resourceName: `${updatedUser.firstName} ${updatedUser.lastName}`,
        oldValues: oldData,
        newValues: newData,
        tags: ["user", "update"],
      },
      context
    );

    if (hasLockChange) {
      const lockAction = updatedUser.isLocked ? "Blocked" : "Unblocked";

      await auditService.logEvent(
        {
          category: AuditCategory.SECURITY,
          action: AuditAction.UPDATE,
          severity: AuditSeverity.MEDIUM,
          description: `${lockAction} user account: ${updatedUser.firstName} ${updatedUser.lastName}`,
          resourceType: "user",
          resourceId: id,
          resourceName: `${updatedUser.firstName} ${updatedUser.lastName}`,
          oldValues: {
            failedLoginAttempts: targetUser.failedLoginAttempts ?? 0,
            isLocked: targetUser.isLocked,
            lockedUntil: targetUser.lockedUntil,
          },
          newValues: {
            failedLoginAttempts: updatedUser.failedLoginAttempts ?? 0,
            isLocked: updatedUser.isLocked,
            lockedUntil: updatedUser.lockedUntil,
          },
          tags: [
            "user",
            "account_lock",
            updatedUser.isLocked ? "block" : "unblock",
          ],
        },
        context
      );
    }

    if (newPassword) {
      await auditService.logEvent(
        {
          category: AuditCategory.SECURITY,
          action: AuditAction.PASSWORD_CHANGED,
          severity: AuditSeverity.MEDIUM,
          description: `Password changed by admin for user: ${updatedUser.firstName} ${updatedUser.lastName}`,
          resourceType: "user",
          resourceId: id,
          resourceName: `${updatedUser.firstName} ${updatedUser.lastName}`,
          tags: ["user", "password_change"],
        },
        context
      );
    }

    if (body.role && body.role !== targetUser.role) {
      await auditService.logEvent(
        {
          category: AuditCategory.USER_MANAGEMENT,
          action: AuditAction.ROLE_ASSIGNED,
          severity: AuditSeverity.MEDIUM,
          description: `Changed role for ${updatedUser.firstName} ${updatedUser.lastName}`,
          resourceType: "user",
          resourceId: id,
          resourceName: `${updatedUser.firstName} ${updatedUser.lastName}`,
          details: { oldRole: targetUser.role, newRole: body.role },
          tags: ["user", "role"],
        },
        context
      );
    }

      return createSuccessResponse(updatedUser, "User updated successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/users/[id] - Deactivate a specific user
// ============================================================================

// Deactivating an account is separated from general user administration:
// managing users (inviting, editing, assigning roles) should not by itself
// let someone remove colleagues' accounts.
export const DELETE = withPermissionAndDB("user_delete")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      // When `permanent=true`, the user is soft-deleted (removed from listings)
      // rather than just deactivated. References are preserved for data integrity.
      const permanent =
        request.nextUrl.searchParams.get("permanent") === "true";
      const verb = permanent ? "delete" : "deactivate";

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid user ID", 400);
      }

      if (id === user.id) {
        return createErrorResponse(`You cannot ${verb} yourself`, 400);
      }

      const targetUser = await User.findById(id).select("_id role firstName lastName");
      if (!targetUser) {
        return createErrorResponse("User not found", 404);
      }

      const targetAccess = await resolveAccessProfile(targetUser.role);
      if (!canManageTargetUser(user, targetAccess)) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      // Deactivating/deleting the final administrator would lock the system out.
      if (await wouldRemoveLastAdmin([id])) {
        return createErrorResponse(LAST_ADMIN_ERROR, 409);
      }

      if (targetUser.role === UserRole.TENANT) {
        const activeLease = await Lease.exists({
          tenantId: id,
          status: LeaseStatus.ACTIVE,
          deletedAt: null,
        });

        if (activeLease) {
          return createErrorResponse(
            `Cannot ${verb} tenant with an active lease. Please terminate the lease first.`,
            409
          );
        }
      }

      // Permanent deletion: block while the user is still assigned to anything.
      // The admin must unassign these first to keep records consistent.
      if (permanent) {
        const activeMaintenanceStatuses = [
          MaintenanceStatus.SUBMITTED,
          MaintenanceStatus.ASSIGNED,
          MaintenanceStatus.IN_PROGRESS,
        ];
        const activeWorkOrderStatuses = [
          WorkOrderStatus.PENDING,
          WorkOrderStatus.ASSIGNED,
          WorkOrderStatus.IN_PROGRESS,
        ];
        const openTicketStatuses = [TicketStatus.OPEN, TicketStatus.IN_PROGRESS];

        const [
          ownedProperties,
          managedProperties,
          maintenanceCount,
          workOrderCount,
          ticketCount,
        ] = await Promise.all([
          Property.countDocuments({ ownerId: id, deletedAt: null }),
          Property.countDocuments({ managerId: id, deletedAt: null }),
          MaintenanceRequest.countDocuments({
            assignedTo: id,
            status: { $in: activeMaintenanceStatuses },
          }),
          WorkOrder.countDocuments({
            assignedTo: id,
            status: { $in: activeWorkOrderStatuses },
            deletedAt: null,
          }),
          Ticket.countDocuments({
            assignedTo: id,
            status: { $in: openTicketStatuses },
          }),
        ]);

        const plural = (n: number, singular: string) =>
          `${n} ${singular}${n === 1 ? "" : "s"}`;

        const blockers: string[] = [];
        const propertyCount = ownedProperties + managedProperties;
        if (propertyCount > 0)
          blockers.push(
            `${propertyCount} ${propertyCount === 1 ? "property" : "properties"}`
          );
        if (maintenanceCount > 0)
          blockers.push(plural(maintenanceCount, "active maintenance request"));
        if (workOrderCount > 0)
          blockers.push(plural(workOrderCount, "open work order"));
        if (ticketCount > 0) blockers.push(plural(ticketCount, "open ticket"));

        if (blockers.length > 0) {
          return createErrorResponse(
            `This user is still assigned to ${blockers.join(
              ", "
            )}. Please unassign them first, then try to delete.`,
            409
          );
        }
      }

      const context = auditService.extractContextFromRequest(request, user);

      const updatedUser = await User.findByIdAndUpdate(
        id,
        permanent
          ? { $set: { isActive: false, deletedAt: new Date() } }
          : { $set: { isActive: false } },
        { new: true }
      ).select("-password -__v");

      if (!updatedUser) {
        return createErrorResponse("User not found", 404);
      }

      // End their sessions rather than relying on the per-request isActive
      // check to turn each one away. That check does hold the line on the API,
      // but leaving the rows behind lists a disabled account as signed-in on
      // the sessions screen, and an administrator disabling an account expects
      // it to be logged out, not merely refused.
      await revokeAllUserSessions(id);

      await auditService.logEvent(
        {
          category: AuditCategory.USER_MANAGEMENT,
          action: AuditAction.DELETE,
          severity: AuditSeverity.HIGH,
          description: `${permanent ? "Deleted" : "Deactivated"} user: ${updatedUser.firstName} ${updatedUser.lastName}`,
          resourceType: "user",
          resourceId: id,
          resourceName: `${updatedUser.firstName} ${updatedUser.lastName}`,
          oldValues: { isActive: true, deletedAt: null },
          newValues: permanent
            ? { isActive: false, deletedAt: updatedUser.deletedAt }
            : { isActive: false },
          tags: ["user", verb],
        },
        context
      );

      return createSuccessResponse(
        updatedUser,
        permanent ? "User deleted successfully" : "User deactivated successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
