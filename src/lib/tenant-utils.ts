/**
 * PropertyPro - Tenant Utilities
 * Helper functions for working with tenant profiles across the application
 */

import { Types, type HydratedDocument, type PopulateOptions } from "mongoose";
import { Tenant } from "@/models";
import type { ITenant } from "@/types";

interface FindTenantProfileOptions {
  /**
   * Populate configuration passed directly to Mongoose populate(). When set to
   * `true` the helper will populate the tenant's `userId` with common fields.
   */
  populate?: boolean | PopulateOptions | PopulateOptions[];
}

const DEFAULT_POPULATE: PopulateOptions = {
  path: "userId",
  select: "firstName lastName email phone",
};

/**
 * Find the optional profile extension without writing during a read request.
 */
export async function findTenantProfile(
  userId: string,
  options: FindTenantProfileOptions = {}
): Promise<HydratedDocument<ITenant> | null> {
  if (!userId) {
    return null;
  }

  const { populate } = options;
  const tenant = await Tenant.findOne({ userId });

  if (!tenant) {
    return null;
  }

  if (populate) {
    const populateConfig = populate === true ? DEFAULT_POPULATE : populate;
    await tenant.populate(populateConfig);
  }

  return tenant as HydratedDocument<ITenant>;
}

export interface TenantIdentityContext {
  tenantProfile: HydratedDocument<ITenant> | null;
  tenantUserId: Types.ObjectId;
  tenantIdentityIds: Types.ObjectId[];
}

export async function resolveTenantIdentityContext(
  userId: string
): Promise<TenantIdentityContext | null> {
  if (!Types.ObjectId.isValid(userId)) return null;

  const tenantUserId = new Types.ObjectId(userId);
  const tenantProfile = await findTenantProfile(userId);
  const ids = new Set<string>([tenantUserId.toString()]);
  if (tenantProfile?._id) ids.add(tenantProfile._id.toString());

  return {
    tenantProfile,
    tenantUserId,
    tenantIdentityIds: [...ids].map((id) => new Types.ObjectId(id)),
  };
}

/**
 * The ids to match against in a tenant-scoped query. Falls back to the bare
 * user id when no identity context was resolved (e.g. a route that hasn't
 * called resolveTenantIdentityContext). Centralizes the "match every identity
 * id" pattern so read routes don't each re-derive it — the drift itself
 * (Payment/Invoice.tenantId sometimes User._id, sometimes Tenant-profile._id)
 * still needs a write-path fix; this only stops the read-side workaround from
 * being duplicated per route.
 */
export function tenantScopeIds(
  identityIds: Types.ObjectId[] | null | undefined,
  userId: string
): Types.ObjectId[] {
  return identityIds?.length ? identityIds : [new Types.ObjectId(userId)];
}

/**
 * Whether `candidateId` (typically a populated ref's _id, as a string) belongs
 * to the tenant's identity set — the ownership-check counterpart of
 * tenantScopeIds, for routes that check "is this record mine?" rather than
 * building a Mongoose `$in` query.
 */
export function isOwnedTenantId(
  candidateId: string | null | undefined,
  identityIds: { toString(): string }[] | null | undefined,
  userId: string
): boolean {
  if (!candidateId) return false;
  const owned = new Set((identityIds ?? []).map((id) => id.toString()));
  owned.add(userId);
  return owned.has(candidateId);
}
