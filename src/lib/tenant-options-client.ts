/**
 * PropertyPro - Client helpers for the tenant picker.
 *
 * Wraps GET /api/tenants/options so forms don't each hand-roll fetch + parse.
 * Pair with <AsyncSearchableSelect>: `searchTenantOptions` for the dropdown,
 * `hydrateTenantOption` so an already-saved tenantId renders its name.
 */

import type { AsyncSelectOption } from "@/components/ui/async-searchable-select";
import type { TenantOption } from "@/lib/tenant-query";

const toSelectOption = (tenant: TenantOption): AsyncSelectOption => ({
  value: tenant.id,
  label: tenant.name || tenant.email || "Unnamed tenant",
  subtitle: tenant.email,
});

async function getOptions(
  query: string,
  signal: AbortSignal
): Promise<TenantOption[]> {
  const response = await fetch(`/api/tenants/options?${query}`, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: Failed to load tenant options`);
  }
  const json = await response.json();
  return Array.isArray(json?.data) ? json.data : [];
}

/** Top matches for what the user typed. Empty search returns the first page. */
export async function searchTenantOptions(
  search: string,
  signal: AbortSignal
): Promise<AsyncSelectOption[]> {
  const params = new URLSearchParams({ limit: "20" });
  if (search.trim()) params.set("search", search.trim());

  const tenants = await getOptions(params.toString(), signal);
  return tenants.map(toSelectOption);
}

/** Resolve one already-selected tenantId to its label (edit forms). */
export async function hydrateTenantOption(
  tenantId: string,
  signal: AbortSignal
): Promise<AsyncSelectOption | null> {
  if (!tenantId) return null;

  const tenants = await getOptions(
    new URLSearchParams({ ids: tenantId }).toString(),
    signal
  );
  const match = tenants.find((tenant) => tenant.id === tenantId);
  return match ? toSelectOption(match) : null;
}
