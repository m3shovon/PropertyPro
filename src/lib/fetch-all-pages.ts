/**
 * PropertyPro - Exhaustive paged fetch for picker/select data
 *
 * Every list endpoint is paginated, and parsePaginationParams() defaults limit
 * to 12 and CLAMPS it to 100. So `fetch("/api/tenants")` returns twelve rows —
 * which is fine for a table with a pager, and silently wrong for a searchable
 * dropdown that is supposed to offer every tenant. A client-side search over a
 * 12-row array simply cannot find the 13th tenant.
 *
 * fetchAllPages() walks the pages until the server reports no more, using the
 * largest page size the server will honour. Use it for bounded option lists
 * (tenants, properties, a single tenant's leases). Do NOT use it for unbounded
 * collections — scope those with a server-side filter first.
 */

/** parsePaginationParams() clamps `limit` to this. Asking for more is pointless. */
const PAGE_LIMIT = 100;

/** Safety net: 50 pages x 100 rows. Guards against a bad hasNext from the API. */
const MAX_PAGES = 50;

/** How to pull rows + hasNext out of one page of a response. */
export interface PageSelector<T> {
  (json: any): { rows: T[]; hasNext: boolean };
}

/** Default shape: `{ data: [...], pagination: { hasNext } }`. */
const defaultSelector = <T,>(json: any) => {
  const pagination = json?.pagination;
  const currentPage = Number(pagination?.page || 0);
  const totalPages = Number(
    pagination?.totalPages ?? pagination?.pages ?? currentPage,
  );
  return {
    rows: Array.isArray(json?.data) ? (json.data as T[]) : [],
    hasNext:
      typeof pagination?.hasNext === "boolean"
        ? pagination.hasNext
        : currentPage > 0 && currentPage < totalPages,
  };
};

/**
 * `/api/users` nests differently: `{ data: { users: [...], pagination } }`.
 * Pass this as the selector rather than special-casing inside the loop.
 */
export const usersSelector = <T,>(json: any) => ({
  rows: Array.isArray(json?.data?.users) ? (json.data.users as T[]) : [],
  hasNext: Boolean(json?.data?.pagination?.hasNext),
});

export async function fetchAllPages<T>(
  path: string,
  params: Record<string, string> = {},
  select: PageSelector<T> = defaultSelector
): Promise<T[]> {
  const results: T[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      ...params,
      page: String(page),
      limit: String(PAGE_LIMIT),
    });

    const response = await fetch(`${path}?${query.toString()}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: Failed to fetch ${path}`);
    }

    const json = await response.json();
    const { rows, hasNext } = select(json);
    results.push(...rows);

    // Stop on an empty page even if hasNext lies — otherwise a buggy endpoint
    // spins until MAX_PAGES. Endpoints that return no pagination block at all
    // (e.g. an admin "show all" branch) return everything in one page.
    if (rows.length === 0 || !hasNext) break;

    if (page === MAX_PAGES) {
      console.warn(
        `fetchAllPages(${path}) hit the ${MAX_PAGES}-page cap; results are truncated.`
      );
    }
  }

  return results;
}
