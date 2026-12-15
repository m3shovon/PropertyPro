"use client";

import { useMemo } from "react";
import { useSession } from "@/lib/auth-client";
import {
  canAccessRoleConfiguration,
  canManageRoles,
  canManageUsers,
  canViewUsers,
  createAccessProfile,
  hasPermission,
} from "@/lib/permissions-manager";
import { useRolePermissions } from "./useRolePermissions";

export function useAuthorization() {
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const {
    permissions,
    isLoading: permissionsLoading,
    error,
    refreshPermissions,
  } = useRolePermissions();

  const accessProfile = useMemo(
    () => createAccessProfile(role, permissions),
    [role, permissions]
  );

  return {
    accessProfile,
    permissions,
    isLoading: status === "loading" || permissionsLoading,
    error,
    refreshPermissions,
    /**
     * Check a single permission from the resolved profile. Lets a screen hide
     * an action the API would refuse, instead of showing a control whose only
     * outcome is a 403 toast.
     */
    can: (permission: string) =>
      hasPermission(accessProfile.permissions, permission),
    canViewUsers: canViewUsers(accessProfile),
    canManageUsers: canManageUsers(accessProfile),
    canManageRoles: canManageRoles(accessProfile),
    canAccessRoleConfiguration: canAccessRoleConfiguration(accessProfile),
    accessLevel: accessProfile.accessLevel,
    isAdmin: accessProfile.isAdmin,
    isManager: accessProfile.isManager,
    isTenant: accessProfile.isTenant,
    isCompanyStaff: accessProfile.isCompanyStaff,
  };
}
