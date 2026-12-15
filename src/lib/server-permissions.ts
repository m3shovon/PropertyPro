import "server-only";

import { Role } from "@/models";
import { UserRole } from "@/types";
import {
  AccessProfile,
  createAccessProfile,
  getSystemRolePermissions,
  normalizeRoleName,
  resolveSystemRole,
} from "./permissions-manager";

const ROLE_PERMISSION_CACHE = new Map<
  string,
  { permissions: string[]; timestamp: number }
>();
const ROLE_PERMISSION_CACHE_TTL = 5 * 60 * 1000;

export async function resolveRolePermissions(
  role: string | null | undefined
): Promise<string[]> {
  const normalizedRole = normalizeRoleName(role) ?? UserRole.TENANT;
  const systemRole = resolveSystemRole(normalizedRole);

  // ADMIN is never overridable, so skip the lookup entirely: it must resolve
  // to its full catalog set even if a stray document claims otherwise.
  if (systemRole === UserRole.ADMIN) {
    return getSystemRolePermissions(systemRole);
  }

  // Built-in roles are stored under their canonical name, so an alias like
  // "property_manager" has to look up "manager" to find its override.
  const lookupName = systemRole ?? normalizedRole;

  const cached = ROLE_PERMISSION_CACHE.get(lookupName);
  if (cached && Date.now() - cached.timestamp < ROLE_PERMISSION_CACHE_TTL) {
    return cached.permissions;
  }

  const storedRole = await Role.findOne({
    name: lookupName,
    isActive: true,
    deletedAt: null,
  })
    .select("permissions")
    .lean();

  // For a system role the stored document is an override that only exists once
  // an operator has saved one; until then the catalog defaults stand. For a
  // custom role there is nothing to fall back to.
  const permissions = Array.isArray(storedRole?.permissions)
    ? storedRole.permissions
    : systemRole
      ? getSystemRolePermissions(systemRole)
      : [];

  ROLE_PERMISSION_CACHE.set(lookupName, {
    permissions,
    timestamp: Date.now(),
  });

  return permissions;
}

export async function resolveAccessProfile(
  role: string | null | undefined
): Promise<AccessProfile> {
  const permissions = await resolveRolePermissions(role);
  return createAccessProfile(role, permissions);
}

export function clearRolePermissionCache(role?: string): void {
  if (role) {
    const normalizedRole = normalizeRoleName(role);
    if (normalizedRole) {
      ROLE_PERMISSION_CACHE.delete(normalizedRole);
      // Overrides are cached under the canonical system name, so an alias must
      // also evict that entry or the edit appears not to have taken effect.
      const systemRole = resolveSystemRole(normalizedRole);
      if (systemRole) ROLE_PERMISSION_CACHE.delete(systemRole);
    }
    return;
  }

  ROLE_PERMISSION_CACHE.clear();
}
