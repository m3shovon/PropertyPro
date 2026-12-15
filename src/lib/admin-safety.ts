/**
 * PropertyPro - Last-admin safety guard
 *
 * Prevents the system from being left with zero administrators. A role change,
 * deactivation, or deletion that would remove the final account capable of
 * managing roles must be blocked, otherwise nobody can recover the system.
 *
 * "Administrator" here means any account that can still administer the system:
 *   - a holder of the system ADMIN role (or any of its aliases), or
 *   - a holder of an active custom role that grants `role_management`.
 */

import mongoose from "mongoose";
import { User, Role } from "@/models";
import { UserRole } from "@/types";
import { getSystemRoleAliases } from "@/lib/permissions-manager";

const RECOVERY_PERMISSION = "role_management";

/**
 * Whether a role (by its resolved permission set) keeps its holders capable of
 * administering the system — i.e. grants `role_management`. This is the SAME
 * definition getAdminRoleNames uses to count admins, so callers must gate the
 * last-admin guard on this, NOT on the broader AccessProfile.isAdmin (which is
 * also true for e.g. a user_management-only role that cannot manage roles).
 */
export function roleGrantsAdminRecovery(
  permissions: readonly string[] | null | undefined
): boolean {
  return Array.isArray(permissions) && permissions.includes(RECOVERY_PERMISSION);
}

/**
 * Every stored `role` string whose holders retain administrator capability:
 * system ADMIN aliases plus the names of active custom roles granting
 * `role_management`.
 */
export async function getAdminRoleNames(): Promise<string[]> {
  const names = new Set<string>(getSystemRoleAliases(UserRole.ADMIN));

  const adminCustomRoles = await Role.find({
    isActive: true,
    deletedAt: null,
    permissions: RECOVERY_PERMISSION,
  })
    .select("name")
    .lean();

  for (const role of adminCustomRoles) {
    if (role?.name) {
      names.add(String(role.name).toLowerCase());
    }
  }

  return [...names];
}

function toObjectIds(ids: string[]): mongoose.Types.ObjectId[] {
  return ids
    .filter((id) => mongoose.isValidObjectId(id))
    .map((id) => new mongoose.Types.ObjectId(id));
}

/**
 * Count of currently active administrators, optionally excluding a set of user
 * ids (the accounts about to be removed from the admin pool).
 */
export async function countActiveAdmins(excludeIds: string[] = []): Promise<number> {
  const adminRoleNames = await getAdminRoleNames();
  const exclude = toObjectIds(excludeIds);

  return User.countDocuments({
    role: { $in: adminRoleNames },
    isActive: true,
    deletedAt: null,
    ...(exclude.length ? { _id: { $nin: exclude } } : {}),
  });
}

/**
 * Whether at least one administrator account exists at all (active or not).
 * Used by the first-run bootstrap endpoint.
 */
export async function anyAdminExists(): Promise<boolean> {
  const adminRoleNames = await getAdminRoleNames();
  const existing = await User.findOne({
    role: { $in: adminRoleNames },
    deletedAt: null,
  })
    .select("_id")
    .lean();
  return Boolean(existing);
}

/**
 * True when applying an operation to `affectedUserIds` (demoting them off the
 * admin role, deactivating, or deleting them) would leave the system with zero
 * active administrators. Returns false when none of the affected users are
 * currently admins, so callers can invoke it unconditionally.
 */
export async function wouldRemoveLastAdmin(
  affectedUserIds: string[]
): Promise<boolean> {
  const ids = toObjectIds(affectedUserIds);
  if (ids.length === 0) {
    return false;
  }

  const adminRoleNames = await getAdminRoleNames();

  const affectedAdminCount = await User.countDocuments({
    _id: { $in: ids },
    role: { $in: adminRoleNames },
    isActive: true,
    deletedAt: null,
  });

  // None of the affected users are administrators -> operation is always safe.
  if (affectedAdminCount === 0) {
    return false;
  }

  const remainingAdmins = await User.countDocuments({
    _id: { $nin: ids },
    role: { $in: adminRoleNames },
    isActive: true,
    deletedAt: null,
  });

  return remainingAdmins === 0;
}

/**
 * True when stripping recovery capability from a custom role — deactivating it,
 * soft-deleting it, or removing `role_management` from its permissions — would
 * leave the system with zero active administrators, because its active holders
 * are the last recovery admins. Callers should invoke this only when the role
 * currently grants `role_management` and the pending change would remove it.
 */
export async function deactivatingRoleRemovesLastAdmin(
  roleName: string
): Promise<boolean> {
  const holders = await User.find({
    role: String(roleName).toLowerCase(),
    isActive: true,
    deletedAt: null,
  })
    .select("_id")
    .lean();

  if (holders.length === 0) {
    return false;
  }

  return wouldRemoveLastAdmin(holders.map((h) => String(h._id)));
}

export const LAST_ADMIN_ERROR =
  "This action would leave the system without an active administrator. Assign the Administrator role to another active user first.";

export const LAST_ADMIN_ROLE_ERROR =
  "This role holds the system's last administrator(s). Assign the Administrator role (or another role with role management) to an active user before changing it.";
