import { UserRole } from "@/types";
import {
  ADMIN_ONLY_PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
} from "./permission-catalog";

export { SYSTEM_ROLE_PERMISSIONS } from "./permission-catalog";

export type AccessLevel = "tenant" | "manager" | "admin";

export interface AccessProfile {
  role: string;
  originalRole: string;
  normalizedRole: string;
  systemRole: UserRole | null;
  permissions: string[];
  accessLevel: AccessLevel;
  isSystemRole: boolean;
  isCustomRole: boolean;
  isAdmin: boolean;
  isManager: boolean;
  isTenant: boolean;
  isCompanyStaff: boolean;
}

const BASELINE_AUTHENTICATED_PERMISSIONS = ["profile_management"] as const;

const ROLE_ALIAS_LOOKUP: Record<string, UserRole> = {
  [UserRole.ADMIN]: UserRole.ADMIN,
  administrator: UserRole.ADMIN,
  "property administrator": UserRole.ADMIN,
  property_administrator: UserRole.ADMIN,
  super_admin: UserRole.ADMIN,
  [UserRole.MANAGER]: UserRole.MANAGER,
  "property manager": UserRole.MANAGER,
  property_manager: UserRole.MANAGER,
  owner: UserRole.MANAGER,
  "property owner": UserRole.MANAGER,
  property_owner: UserRole.MANAGER,
  landlord: UserRole.MANAGER,
  "maintenance staff": UserRole.MANAGER,
  maintenance_staff: UserRole.MANAGER,
  "leasing agent": UserRole.MANAGER,
  leasing_agent: UserRole.MANAGER,
  [UserRole.TENANT]: UserRole.TENANT,
  renter: UserRole.TENANT,
  resident: UserRole.TENANT,
};

export function normalizeRoleName(role?: string | null): string | null {
  const value = role?.trim();
  return value ? value.toLowerCase() : null;
}

export function resolveSystemRole(role?: string | null): UserRole | null {
  const normalizedRole = normalizeRoleName(role);
  return normalizedRole ? ROLE_ALIAS_LOOKUP[normalizedRole] ?? null : null;
}

/**
 * Every stored role-name string that resolves to the given system role,
 * including its aliases (e.g. ADMIN -> ["admin", "administrator", "super_admin", ...]).
 * Used to query the User collection for holders of a system role.
 */
export function getSystemRoleAliases(role: UserRole): string[] {
  return Object.entries(ROLE_ALIAS_LOOKUP)
    .filter(([, mapped]) => mapped === role)
    .map(([alias]) => alias);
}

/**
 * Every name that already resolves to a built-in role, and therefore may not be
 * reused for a custom one.
 *
 * A custom role whose name collides with an alias is silently ignored: both
 * `resolveRolePermissions` and `createAccessProfile` resolve the alias first and
 * hand back the built-in role's catalog set, so the permissions the operator
 * actually configured are never read. A role created as a restricted "landlord"
 * would grant full MANAGER instead — quietly, with the UI still showing the two
 * permissions that were chosen.
 */
export function isReservedRoleName(name?: string | null): boolean {
  const normalizedRole = normalizeRoleName(name);
  return normalizedRole ? normalizedRole in ROLE_ALIAS_LOOKUP : false;
}

/** Sorted list of reserved names, for error messages and admin tooling. */
export function getReservedRoleNames(): string[] {
  return Object.keys(ROLE_ALIAS_LOOKUP).sort();
}

export function getSystemRolePermissions(role: UserRole): string[] {
  return Array.from(SYSTEM_ROLE_PERMISSIONS[role] ?? []);
}

/**
 * Whether a built-in role's permission set may be overridden.
 *
 * MANAGER and TENANT are editable: an operator needs to decide locally what a
 * manager may do — most immediately, whether they get the delete grants, which
 * no longer ride along with `*_edit`.
 *
 * ADMIN is not. It is the recovery role: it is the only guaranteed holder of
 * `role_management`, so an edit that dropped that permission would remove the
 * ability to undo the edit. Locking it means there is always a way back.
 *
 * No system role is ever deletable — deleting one would orphan every user
 * holding it, with no role left to resolve their permissions from.
 */
export function isSystemRoleEditable(
  role: string | null | undefined
): boolean {
  const systemRole = resolveSystemRole(normalizeRoleName(role));
  return systemRole === UserRole.MANAGER || systemRole === UserRole.TENANT;
}

export function getUniquePermissions(permissions: readonly string[]): string[] {
  return [...new Set(permissions.filter(Boolean).map((permission) => permission.trim()))];
}

export function hasPermission(
  permissions: readonly string[],
  permission: string
): boolean {
  return permissions.includes(permission);
}

export function hasAnyPermission(
  permissions: readonly string[],
  requiredPermissions: readonly string[]
): boolean {
  return requiredPermissions.some((permission) => permissions.includes(permission));
}

export function hasAllPermissions(
  permissions: readonly string[],
  requiredPermissions: readonly string[]
): boolean {
  return requiredPermissions.every((permission) => permissions.includes(permission));
}

export function hasRequiredRole(
  userRole: string | null | undefined,
  requiredRoles: readonly string[]
): boolean {
  const normalizedUserRole = normalizeRoleName(userRole);
  const resolvedUserRole = resolveSystemRole(userRole);

  if (!normalizedUserRole) {
    return false;
  }

  return requiredRoles.some((requiredRole) => {
    const normalizedRequiredRole = normalizeRoleName(requiredRole);
    if (!normalizedRequiredRole) {
      return false;
    }

    if (normalizedUserRole === normalizedRequiredRole) {
      return true;
    }

    const resolvedRequiredRole = resolveSystemRole(requiredRole);
    return Boolean(
      resolvedUserRole &&
        resolvedRequiredRole &&
        resolvedUserRole === resolvedRequiredRole
    );
  });
}

export function matchesRequiredRoles(
  profile: AccessProfile,
  requiredRoles: readonly string[]
): boolean {
  if (requiredRoles.length === 0) {
    return true;
  }

  if (hasRequiredRole(profile.originalRole, requiredRoles)) {
    return true;
  }

  const resolvedRequiredRoles = requiredRoles
    .map((requiredRole) => resolveSystemRole(requiredRole))
    .filter((role): role is UserRole => Boolean(role));

  if (resolvedRequiredRoles.length === 0) {
    return false;
  }

  return resolvedRequiredRoles.some((requiredRole) => {
    switch (requiredRole) {
      case UserRole.ADMIN:
        return profile.isAdmin;
      case UserRole.MANAGER:
        return profile.isManager || profile.isAdmin;
      case UserRole.TENANT:
        return profile.isTenant;
      default:
        return false;
    }
  });
}

export function getAccessLevel(
  role: string | null | undefined,
  permissions: readonly string[]
): AccessLevel {
  const systemRole = resolveSystemRole(role);

  if (systemRole === UserRole.ADMIN) {
    return "admin";
  }

  if (systemRole === UserRole.MANAGER) {
    return "manager";
  }

  if (systemRole === UserRole.TENANT) {
    return "tenant";
  }

  // --- Custom (non-system) roles ---
  // An admin-only permission elevates the role to admin.
  if (hasAnyPermission(permissions, ADMIN_ONLY_PERMISSIONS)) {
    return "admin";
  }

  // Any custom role that carries a real (non-baseline) permission is company
  // staff. The tenant tier is ONLY ever the system TENANT role — never inferred
  // from a custom role's permission mix. Without this, a staff role built from
  // "operational" permissions that happen to sit outside MANAGER_LEVEL_PERMISSIONS
  // (e.g. work_orders, user_view, maintenance_history) was misclassified as a
  // tenant: routed to the tenant dashboard, denied staff nav, and 500'd on APIs
  // because tenant-identity resolution has no profile for a staff account.
  const baseline = BASELINE_AUTHENTICATED_PERMISSIONS as readonly string[];
  const hasRealPermission = permissions.some(
    (permission) => permission && !baseline.includes(permission)
  );
  if (hasRealPermission) {
    return "manager";
  }

  // Baseline-only or unresolved role (e.g. a role name that matched no active
  // custom role): fall back to the least-privileged tenant tier.
  return "tenant";
}

export function createAccessProfile(
  role: string | null | undefined,
  resolvedPermissions: readonly string[] = []
): AccessProfile {
  const normalizedRole = normalizeRoleName(role) ?? UserRole.TENANT;
  const systemRole = resolveSystemRole(normalizedRole);
  const originalRole = normalizedRole;
  // A built-in role's permissions are its catalog defaults UNTIL an operator
  // saves an override for it, at which point the resolved set is authoritative.
  // Callers that pass nothing still get the static defaults, so every existing
  // call site keeps its previous behaviour. ADMIN cannot be overridden (see
  // isSystemRoleEditable), so its defaults always win regardless of what is
  // stored — that is what keeps the recovery path intact.
  const hasResolvedOverride = resolvedPermissions.length > 0;
  const rolePermissions =
    systemRole && (!hasResolvedOverride || !isSystemRoleEditable(systemRole))
      ? getSystemRolePermissions(systemRole)
      : Array.from(resolvedPermissions);
  const permissions = getUniquePermissions([
    ...BASELINE_AUTHENTICATED_PERMISSIONS,
    ...rolePermissions,
  ]);
  const accessLevel = getAccessLevel(normalizedRole, permissions);

  return {
    role: systemRole ?? normalizedRole,
    originalRole,
    normalizedRole,
    systemRole,
    permissions,
    accessLevel,
    isSystemRole: normalizedRole === systemRole,
    isCustomRole: !systemRole,
    isAdmin: accessLevel === "admin",
    isManager: accessLevel === "manager",
    isTenant: accessLevel === "tenant",
    isCompanyStaff: accessLevel === "admin" || accessLevel === "manager",
  };
}

export function getAccessLevelRank(accessLevel: AccessLevel): number {
  switch (accessLevel) {
    case "admin":
      return 3;
    case "manager":
      return 2;
    default:
      return 1;
  }
}

export function canViewUsers(profile: AccessProfile): boolean {
  return hasAnyPermission(profile.permissions, ["user_view", "user_management"]);
}

export function canManageUsers(profile: AccessProfile): boolean {
  return hasPermission(profile.permissions, "user_management");
}

export function canManageRoles(profile: AccessProfile): boolean {
  return hasPermission(profile.permissions, "role_management");
}

export function canAccessRoleConfiguration(profile: AccessProfile): boolean {
  return canManageRoles(profile);
}

export function canViewTargetUser(
  actor: AccessProfile,
  target: AccessProfile,
  options: { isSelf?: boolean } = {}
): boolean {
  const { isSelf = false } = options;

  if (isSelf) {
    return true;
  }

  if (actor.isAdmin) {
    return true;
  }

  return (
    getAccessLevelRank(actor.accessLevel) >=
    getAccessLevelRank(target.accessLevel)
  );
}

export function canManageTargetUser(
  actor: AccessProfile,
  target: AccessProfile,
  options: { isSelf?: boolean } = {}
): boolean {
  const { isSelf = false } = options;

  if (isSelf) {
    return true;
  }

  if (actor.isAdmin) {
    return true;
  }

  return getAccessLevelRank(actor.accessLevel) > getAccessLevelRank(target.accessLevel);
}

export function canManageTargetRole(
  actor: AccessProfile,
  targetRoleProfile: AccessProfile
): boolean {
  if (!canManageRoles(actor)) {
    return false;
  }

  if (actor.isAdmin) {
    return true;
  }

  return (
    getAccessLevelRank(actor.accessLevel) >
    getAccessLevelRank(targetRoleProfile.accessLevel)
  );
}

export function isAdminRole(role?: string | null): boolean {
  return resolveSystemRole(role) === UserRole.ADMIN;
}

export function isManagerRole(role?: string | null): boolean {
  return resolveSystemRole(role) === UserRole.MANAGER;
}

export function isTenantRole(role?: string | null): boolean {
  return resolveSystemRole(role) === UserRole.TENANT;
}

export function canBeAssignedMaintenance(role?: string | null): boolean {
  const systemRole = resolveSystemRole(role);
  return systemRole === UserRole.ADMIN || systemRole === UserRole.MANAGER;
}

export function formatRoleLabel(role?: string | null): string {
  const normalizedRole = normalizeRoleName(role);
  if (!normalizedRole) {
    return "Unknown";
  }

  return normalizedRole.replace(/_/g, " ").replace(/\b\w/g, (char) =>
    char.toUpperCase()
  );
}
