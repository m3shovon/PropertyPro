import Role from "@/models/Role";
import { UserRole } from "@/types";
import { createAccessProfile } from "@/lib/permissions-manager";

/** Database-aware tenant population, including aliases and custom roles. */
export async function buildTenantServerBaseQuery(): Promise<
  Record<string, unknown>
> {
  const customRoles = await Role.find({ isActive: true, deletedAt: null })
    .select("name permissions")
    .lean();
  const roleNames = new Set<string>([UserRole.TENANT, "renter", "resident"]);

  for (const role of customRoles) {
    if (createAccessProfile(role.name, role.permissions).isTenant) {
      roleNames.add(role.name);
    }
  }

  return { role: { $in: [...roleNames] }, deletedAt: null };
}
