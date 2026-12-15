/**
 * PropertyPro - Tenant picker options
 *
 * A deliberately tiny endpoint for typeahead dropdowns. It returns at most
 * `limit` rows with three fields, never full tenant documents.
 *
 * Two modes:
 *   GET ?search=ann&limit=20   -> top matches for the typed query
 *   GET ?ids=<id>,<id>         -> hydrate already-selected values
 *
 * The `ids` mode exists because a picker that only ever loads search results
 * cannot render the label of a value it never searched for. On an edit form the
 * saved tenantId would show as blank — the value is there, the label is not.
 *
 * Why not reuse GET /api/tenants? That endpoint paginates (limit defaults to 12,
 * clamped to 100) and returns whole documents. Feeding a searchable dropdown
 * from it means the search can only ever see the first page.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Types } from "mongoose";
import { User } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  buildTenantSearchFilter,
  type TenantOption,
} from "@/lib/tenant-query";
import { buildTenantServerBaseQuery } from "@/lib/tenant-query.server";

/** Hard ceiling on rows returned. A dropdown never needs more. */
const MAX_LIMIT = 25;

/** Cap on hydration ids, so `?ids=` cannot be used to dump the collection. */
const MAX_IDS = 50;

const toOption = (doc: any): TenantOption => ({
  id: doc?._id?.toString?.() ?? "",
  name: `${doc?.firstName ?? ""} ${doc?.lastName ?? ""}`.trim(),
  email: doc?.email ?? "",
});

export const GET = withPermissionAndDB("tenant_view")(async (
  _user: AuthenticatedAccessUser,
  request: NextRequest
) => {
  try {
    const { searchParams } = new URL(request.url);
    const ids = searchParams.get("ids");
    const search = searchParams.get("search") ?? undefined;

    const requested = parseInt(searchParams.get("limit") || "20", 10);
    const limit = Math.min(
      Number.isFinite(requested) && requested > 0 ? requested : 20,
      MAX_LIMIT
    );

    const tenantBaseQuery = await buildTenantServerBaseQuery();

    // Projection: three fields, nothing else. A tenant document carries
    // employment info, history arrays and settings that a dropdown never reads.
    const projection = { firstName: 1, lastName: 1, email: 1 };

    // --- Hydration mode -----------------------------------------------------
    if (ids) {
      const validIds = ids
        .split(",")
        .map((id) => id.trim())
        .filter((id) => Types.ObjectId.isValid(id))
        .slice(0, MAX_IDS);

      if (validIds.length === 0) {
        return createSuccessResponse([], "No valid ids");
      }

      const docs = await User.find(
        { ...tenantBaseQuery, _id: { $in: validIds } },
        projection
      ).lean();

      return createSuccessResponse(docs.map(toOption), "Tenant options");
    }

    // --- Search mode --------------------------------------------------------
    const docs = await User.find(
      { ...tenantBaseQuery, ...buildTenantSearchFilter(search) },
      projection
    )
      .sort({ firstName: 1, lastName: 1 })
      .limit(limit)
      .lean();

    return createSuccessResponse(docs.map(toOption), "Tenant options");
  } catch (error) {
    return handleApiError(error);
  }
});
