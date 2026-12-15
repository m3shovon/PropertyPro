/**
 * PropertyPro - Shared tenant query definition
 *
 * The tenant list (GET /api/tenants) and the tenant summary counters
 * (GET /api/tenants/summary) must select the SAME population, or the stat cards
 * disagree with the table beneath them. Both derive their match stage from
 * buildTenantBaseQuery() so the definition of "a tenant" lives in one place.
 *
 * Note this intentionally does NOT filter on `isActive`. The list route never
 * has, and /api/tenants/statistics does — which is why those two endpoints
 * report different totals. Do not "fix" that by adding isActive here without
 * also deciding what the tenant list itself should show.
 */

import { UserRole } from "@/types";

export function buildTenantBaseQuery(): Record<string, unknown> {
  return {
    role: UserRole.TENANT,
    deletedAt: null, // Exclude soft-deleted tenants
  };
}

/** tenantStatus values that count as "awaiting background check / review". */
export const PENDING_TENANT_STATUSES = [
  "application_submitted",
  "under_review",
] as const;

/**
 * Escape user input before embedding it in a $regex.
 *
 * Without this, a user typing `.*` or `(a+)+` injects a regex into the query:
 * at best it matches everything, at worst it is a catastrophic-backtracking
 * ReDoS against the database. Never interpolate raw input into $regex.
 */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Server-side name/email search for the tenant picker.
 *
 * Anchored (`^`) so it reads as a "starts with" typeahead rather than a
 * substring scan. Matching is per-field, so "nyam" still finds a tenant whose
 * LAST name starts with it.
 *
 * Scale note: `$options: "i"` prevents MongoDB from using an index for this
 * predicate, so it is evaluated after the role index narrows the candidates.
 * With a `.limit()` the server stops as soon as it has enough matches, which is
 * fine into the low tens of thousands of tenants. Past that, add a normalized
 * lowercase `searchName` field plus a compound index and drop the `i` flag —
 * do NOT simply widen this regex.
 */
export function buildTenantSearchFilter(
  search?: string
): Record<string, unknown> {
  const term = search?.trim();
  if (!term) return {};

  const safe = escapeRegex(term);
  return {
    $or: [
      { firstName: { $regex: `^${safe}`, $options: "i" } },
      { lastName: { $regex: `^${safe}`, $options: "i" } },
      { email: { $regex: `^${safe}`, $options: "i" } },
    ],
  };
}

/** A single row in a tenant picker. Deliberately tiny — no full documents. */
export interface TenantOption {
  id: string;
  name: string;
  email: string;
}

export interface TenantSummary {
  total: number;
  active: number;
  pending: number;
  thisMonthApplications: number;
  lastMonthApplications: number;
}

/** Zeroed counters, for the loading and error states. */
export const EMPTY_TENANT_SUMMARY: TenantSummary = {
  total: 0,
  active: 0,
  pending: 0,
  thisMonthApplications: 0,
  lastMonthApplications: 0,
};
