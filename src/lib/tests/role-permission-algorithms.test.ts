import assert from "node:assert/strict";
import test from "node:test";
import { UserRole } from "@/types";
import {
  createAccessProfile,
  getReservedRoleNames,
  getSystemRolePermissions,
  isReservedRoleName,
  isSystemRoleEditable,
} from "@/lib/permissions-manager";
import {
  DELETE_PERMISSIONS,
  SYSTEM_PERMISSIONS,
  SYSTEM_ROLE_PERMISSIONS,
  isDeletePermission,
} from "@/lib/permission-catalog";

test("deleting is a separate grant from editing for every module", () => {
  // The whole point of these permissions: a role that can edit a record must
  // not be able to remove it just by virtue of being able to edit it.
  for (const permission of DELETE_PERMISSIONS) {
    assert.ok(
      (SYSTEM_PERMISSIONS as readonly string[]).includes(permission),
      `${permission} must exist in the catalog to be assignable`
    );
    assert.equal(isDeletePermission(permission), true);
  }
  assert.equal(isDeletePermission("lease_edit"), false);
  assert.equal(isDeletePermission("lease_management"), false);
});

test("only the administrator role carries delete rights out of the box", () => {
  const admin = SYSTEM_ROLE_PERMISSIONS[UserRole.ADMIN] as readonly string[];
  const manager = SYSTEM_ROLE_PERMISSIONS[UserRole.MANAGER] as readonly string[];
  const tenant = SYSTEM_ROLE_PERMISSIONS[UserRole.TENANT] as readonly string[];

  for (const permission of DELETE_PERMISSIONS) {
    assert.ok(admin.includes(permission), `admin should grant ${permission}`);
    assert.equal(
      manager.includes(permission),
      false,
      `manager must not grant ${permission} by default`
    );
    assert.equal(
      tenant.includes(permission),
      false,
      `tenant must not grant ${permission}`
    );
  }

  // The manager default is otherwise unchanged — this is a narrowing of delete
  // rights only, not a general reduction of what a manager can do.
  assert.ok(manager.includes("lease_edit"));
  assert.ok(manager.includes("lease_management"));
});

test("built-in roles are editable except the administrator recovery role", () => {
  assert.equal(isSystemRoleEditable(UserRole.MANAGER), true);
  assert.equal(isSystemRoleEditable(UserRole.TENANT), true);
  // Admin is the only guaranteed holder of role_management. If it could be
  // edited, an edit that dropped that permission would remove the ability to
  // undo the edit — a one-way door out of the system.
  assert.equal(isSystemRoleEditable(UserRole.ADMIN), false);
  // Aliases resolve to their canonical role before the check.
  assert.equal(isSystemRoleEditable("property_manager"), true);
  assert.equal(isSystemRoleEditable("super_admin"), false);
});

test("a saved override replaces a manager's defaults, absence keeps them", () => {
  const overridden = createAccessProfile(UserRole.MANAGER, [
    "lease_view",
    "lease_delete",
  ]);
  assert.ok(overridden.permissions.includes("lease_delete"));
  assert.ok(
    !overridden.permissions.includes("property_create"),
    "an override replaces the default set rather than adding to it"
  );

  // No override supplied: every existing caller keeps the catalog behaviour.
  const defaulted = createAccessProfile(UserRole.MANAGER);
  assert.deepEqual(
    defaulted.permissions.filter((permission) =>
      isDeletePermission(permission)
    ),
    []
  );
  assert.ok(defaulted.permissions.includes("lease_edit"));
});

test("the administrator role ignores any attempt to override it", () => {
  // Even if a Role document somehow claims otherwise, admin resolves to its
  // full catalog set — including the recovery permission.
  const attacked = createAccessProfile(UserRole.ADMIN, ["lease_view"]);
  assert.ok(attacked.permissions.includes("role_management"));
  assert.ok(attacked.permissions.includes("user_delete"));
  for (const permission of getSystemRolePermissions(UserRole.ADMIN)) {
    assert.ok(
      attacked.permissions.includes(permission),
      `admin must retain ${permission}`
    );
  }
});

test("every alias of a built-in role is reserved against custom-role reuse", () => {
  // A custom role named after an alias is silently ignored — the alias resolves
  // to the built-in role first, so the configured permissions are never read.
  // Creating one must therefore be refused, which means every alias has to be
  // reported as reserved.
  for (const alias of ["super_admin", "administrator", "owner", "landlord"]) {
    assert.equal(
      isReservedRoleName(alias),
      true,
      `${alias} resolves to a built-in role and must be reserved`
    );
  }

  // Matching is case- and whitespace-insensitive, because the name is
  // normalized the same way before it is resolved.
  assert.equal(isReservedRoleName("  SUPER_ADMIN  "), true);

  // A genuinely new name stays available, otherwise custom roles are unusable.
  assert.equal(isReservedRoleName("regional_supervisor"), false);
  assert.equal(isReservedRoleName(null), false);
});

test("reserved names are exactly the names that resolve to a built-in role", () => {
  // The guard in POST /api/roles is only correct while these two agree: any
  // name that resolves to a built-in role must also be reported as reserved.
  for (const name of getReservedRoleNames()) {
    assert.equal(
      isReservedRoleName(name),
      true,
      `${name} is listed as reserved and must be detected as reserved`
    );
    assert.notEqual(
      createAccessProfile(name).systemRole,
      null,
      `${name} is listed as reserved, so it must resolve to a built-in role`
    );
  }
});
