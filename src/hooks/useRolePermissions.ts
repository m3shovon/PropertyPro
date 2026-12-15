/**
 * PropertyPro - Role Permissions Hook
 * Enhanced permission management supporting both system and custom roles
 */

"use client";

import { useState, useEffect, useCallback } from "react";
import { useSession } from "@/lib/auth-client";
import { UserRole, IRoleConfig } from "@/types";
import {
  SYSTEM_ROLE_PERMISSIONS,
  formatRoleLabel,
  normalizeRoleName,
  resolveSystemRole,
} from "@/lib/role-utils";
import { isSystemRoleEditable } from "@/lib/permissions-manager";

// ============================================================================
// TYPES
// ============================================================================

interface RolePermissionsData {
  permissions: string[];
  roleInfo: IRoleConfig | null;
  isLoading: boolean;
  error: string | null;
}

interface UseRolePermissionsReturn extends RolePermissionsData {
  hasPermission: (permission: string) => boolean;
  hasAnyPermission: (permissions: string[]) => boolean;
  hasAllPermissions: (permissions: string[]) => boolean;
  refreshPermissions: () => Promise<void>;
  isSystemRole: boolean;
  isCustomRole: boolean;
}

// ============================================================================
// PERMISSION CACHE
// ============================================================================

const permissionCache = new Map<
  string,
  { permissions: string[]; timestamp: number; roleInfo: IRoleConfig | null }
>();
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

// ============================================================================
// HOOK IMPLEMENTATION
// ============================================================================

export function useRolePermissions(
  targetRole?: string
): UseRolePermissionsReturn {
  const { data: session } = useSession();
  const userRole = targetRole || session?.user?.role;
  const resolvedSystemRole = resolveSystemRole(userRole);

  const [permissionsData, setPermissionsData] = useState<RolePermissionsData>({
    permissions: [],
    roleInfo: null,
    isLoading: true,
    error: null,
  });

  // Check if role is a system role
  const isSystemRole = Boolean(resolvedSystemRole);
  const isCustomRole = userRole ? !resolvedSystemRole : false;

  // Fetch a stored role definition. Returns null when the server has no
  // document for the role — for a built-in role that just means "no override
  // saved", which is the normal case and not an error worth reporting.
  const fetchStoredRole = useCallback(
    async (
      roleName: string
    ): Promise<{ permissions: string[]; roleInfo: IRoleConfig } | null> => {
      const normalizedRoleName = normalizeRoleName(roleName) ?? roleName;

      // Check cache first
      const cached = permissionCache.get(normalizedRoleName);
      if (
        cached &&
        cached.roleInfo &&
        Date.now() - cached.timestamp < CACHE_DURATION
      ) {
        return { permissions: cached.permissions, roleInfo: cached.roleInfo };
      }

      const response = await fetch(
        `/api/roles?search=${encodeURIComponent(normalizedRoleName)}&limit=1`
      );
      if (!response.ok) {
        throw new Error(
          `Failed to fetch role permissions: ${response.statusText}`
        );
      }

      const data = await response.json();
      const roles = data?.data?.roles ?? data?.roles ?? [];
      const role = roles.find(
        (r: IRoleConfig) => normalizeRoleName(r.name) === normalizedRoleName
      );

      if (!role) {
        return null;
      }

      // Cache the result
      permissionCache.set(normalizedRoleName, {
        permissions: role.permissions,
        roleInfo: role,
        timestamp: Date.now(),
      });

      return { permissions: role.permissions, roleInfo: role };
    },
    []
  );

  // Load permissions
  const loadPermissions = useCallback(async () => {
    if (!userRole) {
      setPermissionsData({
        permissions: [],
        roleInfo: null,
        isLoading: false,
        error: "No role specified",
      });
      return;
    }

    setPermissionsData((prev) => ({ ...prev, isLoading: true, error: null }));

    try {
      if (resolvedSystemRole) {
        // Handle system roles. MANAGER and TENANT may carry a saved override,
        // so ask the server what they actually grant and fall back to the
        // catalog defaults when no override exists (or the request fails).
        // ADMIN is never overridable, so it skips the round-trip entirely.
        let permissions: IRoleConfig["permissions"] = [
          ...(SYSTEM_ROLE_PERMISSIONS[resolvedSystemRole] || []),
        ];
        if (isSystemRoleEditable(resolvedSystemRole)) {
          try {
            const override = await fetchStoredRole(resolvedSystemRole);
            if (override && override.permissions.length > 0) {
              permissions = override.permissions;
            }
          } catch (error) {
            // The request itself failed (offline, server error). Keep the
            // catalog defaults rather than locking the user out of their UI.
            console.warn("Could not load role permission override:", error);
          }
        }
        const normalizedUserRole = normalizeRoleName(userRole);
        const roleLabel = formatRoleLabel(userRole);
        const roleInfo: IRoleConfig = {
          name: userRole,
          label: roleLabel,
          description:
            normalizedUserRole === resolvedSystemRole
              ? `System role: ${resolvedSystemRole}`
              : `${roleLabel} uses ${resolvedSystemRole} access rules`,
          permissions,
          isSystem: normalizedUserRole === resolvedSystemRole,
          isActive: true,
          color:
            resolvedSystemRole === UserRole.ADMIN
              ? "destructive"
              : resolvedSystemRole === UserRole.MANAGER
              ? "default"
              : "outline",
          userCount: 0,
          canEdit: isSystemRoleEditable(resolvedSystemRole),
          canDelete: false,
        };

        setPermissionsData({
          permissions,
          roleInfo,
          isLoading: false,
          error: null,
        });
      } else {
        // Handle custom roles
        const normalizedUserRole = normalizeRoleName(userRole) ?? userRole;
        const stored = await fetchStoredRole(normalizedUserRole);
        if (!stored) {
          throw new Error(`Role '${normalizedUserRole}' not found`);
        }
        setPermissionsData({
          permissions: stored.permissions,
          roleInfo: stored.roleInfo,
          isLoading: false,
          error: null,
        });
      }
    } catch (error) {
      setPermissionsData({
        permissions: [],
        roleInfo: null,
        isLoading: false,
        error:
          error instanceof Error ? error.message : "Failed to load permissions",
      });
    }
  }, [userRole, resolvedSystemRole, fetchStoredRole]);

  // Refresh permissions (clears cache)
  const refreshPermissions = useCallback(async () => {
    if (userRole) {
      permissionCache.delete(normalizeRoleName(userRole) ?? userRole);
      // Overrides are cached under the canonical system name, so an alias must
      // drop that entry too or a just-saved edit keeps reading the old set.
      if (resolvedSystemRole) permissionCache.delete(resolvedSystemRole);
    }
    await loadPermissions();
  }, [userRole, resolvedSystemRole, loadPermissions]);

  // Permission checking functions
  const hasPermission = useCallback(
    (permission: string): boolean => {
      return permissionsData.permissions.includes(permission);
    },
    [permissionsData.permissions]
  );

  const hasAnyPermission = useCallback(
    (permissions: string[]): boolean => {
      return permissions.some((permission) =>
        permissionsData.permissions.includes(permission)
      );
    },
    [permissionsData.permissions]
  );

  const hasAllPermissions = useCallback(
    (permissions: string[]): boolean => {
      return permissions.every((permission) =>
        permissionsData.permissions.includes(permission)
      );
    },
    [permissionsData.permissions]
  );

  // Load permissions on mount and when role changes
  useEffect(() => {
    loadPermissions();
  }, [loadPermissions]);

  return {
    ...permissionsData,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    refreshPermissions,
    isSystemRole,
    isCustomRole,
  };
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Get permissions for a role (cached version)
 */
export async function getRolePermissions(roleName: string): Promise<string[]> {
  // Check if it's a system role
  const resolvedSystemRole = resolveSystemRole(roleName);
  if (resolvedSystemRole) {
    return [...(SYSTEM_ROLE_PERMISSIONS[resolvedSystemRole] || [])];
  }

  // Check cache for custom roles
  const normalizedRoleName = normalizeRoleName(roleName) ?? roleName;
  const cached = permissionCache.get(normalizedRoleName);
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return cached.permissions;
  }

  // Fetch from API for custom roles
  try {
    const response = await fetch(
      `/api/roles?search=${encodeURIComponent(normalizedRoleName)}&limit=1`
    );
    if (!response.ok) {
      throw new Error(
        `Failed to fetch role permissions: ${response.statusText}`
      );
    }

    const data = await response.json();
    const roles = data?.data?.roles ?? data?.roles ?? [];
    const role = roles.find(
      (r: IRoleConfig) => normalizeRoleName(r.name) === normalizedRoleName
    );

    if (!role) {
      return [];
    }

    // Cache the result
    permissionCache.set(normalizedRoleName, {
      permissions: role.permissions,
      roleInfo: role,
      timestamp: Date.now(),
    });

    return role.permissions;
  } catch (error) {
    console.error("Error fetching role permissions:", error);
    return [];
  }
}

/**
 * Clear permission cache for a specific role or all roles
 */
export function clearPermissionCache(roleName?: string): void {
  if (roleName) {
    permissionCache.delete(normalizeRoleName(roleName) ?? roleName);
  } else {
    permissionCache.clear();
  }
}

// ============================================================================
// AVAILABLE ROLES HOOK (UNION: SYSTEM + CUSTOM)
// ============================================================================

export function useAvailableRoles() {
  const [roles, setRoles] = useState<IRoleConfig[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadRoles = async () => {
      try {
        setIsLoading(true);
        setError(null);
        const res = await fetch("/api/roles?includeSystem=true");
        if (!res.ok) {
          throw new Error(`Failed to load roles: ${res.statusText}`);
        }
        const data = await res.json();
        const rolesRaw: IRoleConfig[] = data?.data?.roles ?? data?.roles ?? [];
        // Sort: system roles first, then custom alphabetically
        const sorted = rolesRaw
          .filter((r) => r?.isActive)
          .sort((a, b) => {
            if (a.isSystem && !b.isSystem) return -1;
            if (!a.isSystem && b.isSystem) return 1;
            return a.label.localeCompare(b.label);
          });
        setRoles(sorted);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load roles");
        setRoles([]);
      } finally {
        setIsLoading(false);
      }
    };
    loadRoles();
  }, []);

  return { roles, isLoading, error };
}
