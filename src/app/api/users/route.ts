/**
 * PropertyPro - Users API Routes
 * Handle user-related operations with role-based access control
 */

import { NextRequest } from "next/server";
import { Lease, User, Role } from "@/models";
import { LeaseStatus, UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { auditService } from "@/lib/audit-service";
import { AuditCategory, AuditAction, AuditSeverity } from "@/models/AuditLog";
import {
  canManageRoles,
  canManageTargetRole,
  canManageTargetUser,
  canViewTargetUser,
  canViewUsers,
  createAccessProfile,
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

async function getRoleAccessMap(users: Array<{ role?: string | null }>) {
  const uniqueRoles = [...new Set(users.map((user) => user.role || UserRole.TENANT))];
  const accessEntries = await Promise.all(
    uniqueRoles.map(async (role) => [role, await resolveAccessProfile(role)] as const)
  );

  return new Map(accessEntries);
}

// ============================================================================
// GET /api/users - Get all users with filtering and pagination
// ============================================================================

export const GET = withPermissionAndDB(["user_view", "user_management"])(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    if (!canViewUsers(user)) {
      return createErrorResponse("Insufficient permissions", 403);
    }

    const { searchParams } = new URL(request.url);

    // Parse query parameters
    const page = Math.max(parseInt(searchParams.get("page") || "1") || 1, 1);
    const requestedLimit = parseInt(searchParams.get("limit") || "12") || 12;
    // Hard cap so a caller cannot pull the whole collection into memory.
    const limit = Math.min(Math.max(requestedLimit, 1), 100);
    const search = searchParams.get("search") || "";
    const role = searchParams.get("role") || "";
    const isActive = searchParams.get("isActive");
    const excludeTenant = searchParams.get("excludeTenant") === "true";
    const companyStaffOnly = searchParams.get("companyStaffOnly") === "true";

    // Build filter query
    const filter: Record<string, any> = {
      // Exclude soft-deleted users
      deletedAt: null,
    };

    // Search filter
    if (search) {
      filter.$or = [
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    // Role filter - support multiple roles separated by comma
    if (role) {
      const roles = role
        .split(",")
        .map((r) => r.trim())
        .filter((r) => r);
      if (roles.length === 1) {
        filter.role = roles[0];
      } else if (roles.length > 1) {
        filter.role = { $in: roles };
      }
    }

    // Fast-path tenant exclusion when no explicit role filter is set; the
    // access-based exclusion below also removes tenant-alias roles (renter/…).
    if (excludeTenant && !filter.role) {
      filter.role = { $ne: UserRole.TENANT };
    }

    // Resolve the access level of every distinct candidate role so the
    // access-based visibility / tenant / company-staff filters can be pushed
    // into the DB query. This lets us paginate at the database instead of
    // loading every matching user into memory and slicing in-process.
    const distinctRoles: string[] = await User.distinct("role", filter);
    const roleAccessMap = new Map(
      await Promise.all(
        distinctRoles.map(
          async (r) => [r, await resolveAccessProfile(r)] as const
        )
      )
    );

    const excludedRoles: string[] = [];
    for (const [roleName, access] of roleAccessMap) {
      const invisible = !canViewTargetUser(user, access, { isSelf: false });
      const tenantExcluded = excludeTenant && access.isTenant;
      const staffExcluded = companyStaffOnly && !access.isCompanyStaff;
      if (invisible || tenantExcluded || staffExcluded) {
        excludedRoles.push(roleName);
      }
    }

    if (excludedRoles.length > 0) {
      filter.$and = [
        ...((filter.$and as any[]) ?? []),
        { role: { $nin: excludedRoles } },
      ];
    }

    // Stats reflect the search/role/tenant filters across all statuses; the
    // paginated list additionally honours the isActive filter.
    const hasStatusFilter =
      isActive !== null && isActive !== undefined && isActive !== "";
    const listFilter = hasStatusFilter
      ? { ...filter, isActive: isActive === "true" }
      : filter;

    const skip = (page - 1) * limit;
    const [total, active, roleGroups, pageUsers] = await Promise.all([
      User.countDocuments(filter),
      User.countDocuments({ ...filter, isActive: true }),
      User.aggregate([
        { $match: filter },
        { $group: { _id: "$role", count: { $sum: 1 } } },
      ]),
      User.find(listFilter)
        .select("-password -__v")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    const listTotal = hasStatusFilter
      ? await User.countDocuments(listFilter)
      : total;

    let adminCount = 0;
    let managerCount = 0;
    for (const group of roleGroups as Array<{ _id: string; count: number }>) {
      const access =
        roleAccessMap.get(group._id) ??
        (await resolveAccessProfile(group._id));
      if (access.isAdmin) adminCount += group.count;
      else if (access.isManager) managerCount += group.count;
    }

    const users = pageUsers.map((targetUser) => ({
      ...targetUser,
      accessProfile: roleAccessMap.get(targetUser.role) ?? null,
    }));

    const pages = Math.ceil(listTotal / limit) || 0;

    return createSuccessResponse({
      users: users,
      pagination: {
        page,
        limit,
        total: listTotal,
        pages,
        hasNext: page < pages,
        hasPrev: page > 1,
      },
      stats: {
        total,
        active,
        inactive: total - active,
        byRole: {
          [UserRole.ADMIN]: adminCount,
          [UserRole.MANAGER]: managerCount,
          [UserRole.TENANT]: 0,
        },
      },
    });
  } catch {
    return createErrorResponse("Failed to fetch users", 500);
  }
  }
);

// ============================================================================
// POST /api/users - Create a new user (Admin only)
// ============================================================================

export const POST = withPermissionAndDB("user_management")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
  try {
    const body = await request.json();

    // Basic validation
    if (!body.email || !body.password || !body.firstName || !body.lastName) {
      return createErrorResponse("Missing required fields", 400);
    }

    // Check the password before the user document exists. setUserPassword
    // would enforce the same policy, but only after the save below — leaving
    // a user with no working credential, whose email then reads as "taken"
    // on the admin's corrected retry.
    const weakness = validatePasswordStrength(body.password);
    if (weakness) {
      return createErrorResponse(weakness, 400);
    }

    // Validate role (system role or existing custom role)
    if (body.role) {
      const isSystemRole = Object.values(UserRole).includes(body.role);
      const targetRoleAccess = isSystemRole
        ? createAccessProfile(body.role)
        : null;

      if (!isSystemRole) {
        const roleExists = await Role.findOne({
          name: body.role,
          isActive: true,
          deletedAt: null,
        }).lean();
        if (!roleExists) {
          return createErrorResponse("Invalid role specified", 400);
        }

        const targetAccess = createAccessProfile(
          roleExists.name,
          roleExists.permissions
        );
        if (!canManageRoles(user) || !canManageTargetRole(user, targetAccess)) {
          return createErrorResponse(
            "You do not have permission to assign this role",
            403
          );
        }
      } else if (body.role !== UserRole.TENANT) {
        if (!canManageRoles(user) || !canManageTargetRole(user, targetRoleAccess!)) {
          return createErrorResponse(
            "You do not have permission to assign this role",
            403
          );
        }
      }
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: body.email });
    if (existingUser) {
      return createErrorResponse("User with this email already exists", 400);
    }

    // Create new user
    const newUser = new User({
      firstName: body.firstName,
      lastName: body.lastName,
      email: body.email,
      role: body.role || UserRole.TENANT,
      phone: body.phone || undefined,
      avatar: body.avatar || undefined,
      isActive: body.isActive !== undefined ? body.isActive : true,
    });

    const savedUser = await newUser.save();

    // The credential lives on the Better Auth account record, not the user.
    // Policy ran above, so a throw here is infrastructure — compensate by
    // removing the just-saved user rather than stranding a credential-less
    // account behind an email that now reads as taken.
    try {
      await setUserPassword(savedUser._id, body.password, {
        revokeSessions: false,
      });
    } catch (error) {
      await User.findByIdAndDelete(savedUser._id);
      throw error;
    }

    // Remove password from response
    const userResponse = savedUser.toObject();
    delete userResponse.password;

    const context = auditService.extractContextFromRequest(request, user);

    await auditService.logEvent(
      {
        category: AuditCategory.USER_MANAGEMENT,
        action: AuditAction.CREATE,
        severity: AuditSeverity.LOW,
        description: `Created user: ${savedUser.firstName} ${savedUser.lastName}`,
        resourceType: "user",
        resourceId: savedUser._id.toString(),
        resourceName: `${savedUser.firstName} ${savedUser.lastName}`,
        newValues: {
          firstName: savedUser.firstName,
          lastName: savedUser.lastName,
          email: savedUser.email,
          role: savedUser.role,
          isActive: savedUser.isActive,
        },
        tags: ["user", "create"],
      },
      context
    );

    return createSuccessResponse(
      { data: userResponse },
      "User created successfully"
    );
  } catch (error) {
    return handleApiError(error);
  }
  }
);

// ============================================================================
// PUT /api/users - Bulk update users (Admin only)
// ============================================================================

export const PUT = withPermissionAndDB("user_management")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();
      const { userIds, updates } = body;

      if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
        return createErrorResponse("User IDs are required", 400);
      }

      if (!updates || typeof updates !== "object") {
        return createErrorResponse("Updates are required", 400);
      }

      const targetUsers = await User.find({
        _id: { $in: userIds },
      })
        .select("_id role")
        .lean();

      if (targetUsers.length !== userIds.length) {
        return createErrorResponse("Some users were not found", 404);
      }

      const roleAccessMap = await getRoleAccessMap(targetUsers);
      const blockedTarget = targetUsers.find((targetUser) => {
        const targetAccess = roleAccessMap.get(targetUser.role || UserRole.TENANT);
        return (
          !targetAccess ||
          !canManageTargetUser(user, targetAccess, {
            isSelf: targetUser._id.toString() === user.id,
          })
        );
      });

      if (blockedTarget) {
        return createErrorResponse(
          "You do not have permission to update one or more selected users",
          403
        );
      }

      if (updates.isActive === false && userIds.includes(user.id)) {
        return createErrorResponse("You cannot deactivate yourself", 400);
      }

      if (updates.role) {
        const targetRoleAccess = await resolveAccessProfile(updates.role);
        if (!canManageRoles(user) || !canManageTargetRole(user, targetRoleAccess)) {
          return createErrorResponse(
            "You do not have permission to assign the selected role",
            403
          );
        }

        // Demoting the final administrator would lock the system out. Gate on
        // role_management (recovery capability), not the broader isAdmin.
        if (
          !roleGrantsAdminRecovery(targetRoleAccess.permissions) &&
          (await wouldRemoveLastAdmin(userIds))
        ) {
          return createErrorResponse(LAST_ADMIN_ERROR, 409);
        }
      }

      // Deactivating the final administrator would lock the system out.
      if (updates.isActive === false && (await wouldRemoveLastAdmin(userIds))) {
        return createErrorResponse(LAST_ADMIN_ERROR, 409);
      }

      // Remove sensitive fields from updates
      delete updates.password;
      delete updates._id;
      delete updates.__v;

      // Perform bulk update
      const result = await User.updateMany(
        { _id: { $in: userIds } },
        { $set: updates }
      );

      // Deactivation must end live sessions, not just refuse the next
      // sign-in — the single-user path does this and the bulk path must not
      // be the quiet exception.
      if (updates.isActive === false) {
        await Promise.all(userIds.map((id: string) => revokeAllUserSessions(id)));
      }

      await auditService.logEvent(
        {
          category: AuditCategory.USER_MANAGEMENT,
          action: AuditAction.BULK_UPDATE,
          severity: AuditSeverity.MEDIUM,
          description: `Bulk updated ${userIds.length} users`,
          details: { userIds, updates },
          tags: ["user", "bulk_update"],
        },
        auditService.extractContextFromRequest(request, user)
      );

      return createSuccessResponse({
        data: {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
        },
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/users - Bulk deactivate users (Admin only)
// ============================================================================

export const DELETE = withPermissionAndDB(["user_delete", "bulk_operations"], {
  requireAllPermissions: true,
})(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const idsParam = searchParams.get("ids");

      if (!idsParam) {
        return createErrorResponse("User IDs are required", 400);
      }

      const userIds = idsParam.split(",");

      if (userIds.includes(user.id)) {
        return createErrorResponse("You cannot deactivate yourself", 400);
      }

      const targetUsers = await User.find({
        _id: { $in: userIds },
      })
        .select("_id role")
        .lean();

      if (targetUsers.length !== userIds.length) {
        return createErrorResponse("Some users were not found", 404);
      }

      const roleAccessMap = await getRoleAccessMap(targetUsers);
      const blockedTarget = targetUsers.find((targetUser) => {
        const targetAccess = roleAccessMap.get(targetUser.role || UserRole.TENANT);
        return !targetAccess || !canManageTargetUser(user, targetAccess);
      });

      if (blockedTarget) {
        return createErrorResponse(
          "You do not have permission to deactivate one or more selected users",
          403
        );
      }

      // Deactivating the final administrator would lock the system out.
      if (await wouldRemoveLastAdmin(userIds)) {
        return createErrorResponse(LAST_ADMIN_ERROR, 409);
      }

      const tenantUserIds = targetUsers
        .filter((targetUser) => targetUser.role === UserRole.TENANT)
        .map((targetUser) => targetUser._id);

      if (tenantUserIds.length > 0) {
        const activeLease = await Lease.exists({
          tenantId: { $in: tenantUserIds },
          status: LeaseStatus.ACTIVE,
          deletedAt: null,
        });

        if (activeLease) {
          return createErrorResponse(
            "Cannot deactivate tenants with active leases. Please terminate the leases first.",
            409
          );
        }
      }

      // Deactivate users instead of deleting them
      const result = await User.updateMany(
        { _id: { $in: userIds } },
        { $set: { isActive: false } }
      );

      // Same contract as single-user deactivation: their sessions end now.
      await Promise.all(userIds.map((id: string) => revokeAllUserSessions(id)));

      await auditService.logEvent(
        {
          category: AuditCategory.USER_MANAGEMENT,
          action: AuditAction.BULK_DELETE,
          severity: AuditSeverity.HIGH,
          description: `Bulk deactivated ${userIds.length} users`,
          details: { userIds },
          tags: ["user", "bulk_deactivate"],
        },
        auditService.extractContextFromRequest(request, user)
      );

      return createSuccessResponse({
        data: {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
        },
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
