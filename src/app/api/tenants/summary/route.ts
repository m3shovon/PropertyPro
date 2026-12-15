/**
 * PropertyPro - Tenant Summary API
 *
 * Counters for the tenant page's stat cards, computed in the database over the
 * same base query the tenant LIST uses (buildTenantBaseQuery).
 *
 * Previously the page fetched `/api/tenants?limit=1000` and counted the array
 * client-side. parsePaginationParams() clamps limit to 100, so the cards showed
 * "100" for a 143-tenant account and every counter silently saturated at the
 * page size. Counting in Mongo removes both the cap and the need to ship up to
 * 100 tenant documents to the browser to produce four integers.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { User } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  PENDING_TENANT_STATUSES,
  type TenantSummary,
} from "@/lib/tenant-query";
import { buildTenantServerBaseQuery } from "@/lib/tenant-query.server";

// ============================================================================
// GET /api/tenants/summary - Counters for the tenant stat cards
// ============================================================================

export const GET = withPermissionAndDB("tenant_view")(async (
  _user: AuthenticatedAccessUser,
  _request: NextRequest
) => {
  try {
    const now = new Date();
    const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    // Day 0 of this month === last day of the previous month.
    const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

    const [result] = await User.aggregate<TenantSummary>([
      { $match: await buildTenantServerBaseQuery() },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: {
            $sum: { $cond: [{ $eq: ["$tenantStatus", "active"] }, 1, 0] },
          },
          pending: {
            $sum: {
              $cond: [
                { $in: ["$tenantStatus", [...PENDING_TENANT_STATUSES]] },
                1,
                0,
              ],
            },
          },
          thisMonthApplications: {
            $sum: {
              $cond: [{ $gte: ["$applicationDate", thisMonthStart] }, 1, 0],
            },
          },
          lastMonthApplications: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ["$applicationDate", lastMonthStart] },
                    { $lte: ["$applicationDate", lastMonthEnd] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $project: { _id: 0 } },
    ]);

    // aggregate() returns [] when the collection has no matching documents.
    const summary: TenantSummary = {
      total: result?.total ?? 0,
      active: result?.active ?? 0,
      pending: result?.pending ?? 0,
      thisMonthApplications: result?.thisMonthApplications ?? 0,
      lastMonthApplications: result?.lastMonthApplications ?? 0,
    };

    return createSuccessResponse(summary, "Tenant summary retrieved");
  } catch (error) {
    return handleApiError(error);
  }
});
