import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cn } from "@/lib/utils";
import { landingFontVariables } from "@/components/landing/fonts-extra";
import { ListingsBrowser } from "@/components/landing/ListingsBrowser";
import { demoPublicListings } from "@/components/landing/listings-data";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import { getListingFacets } from "@/lib/listings/facets";
import { queryPublicListings } from "@/lib/listings/public-listings";
import {
  facetsFromListings,
  LISTINGS_PAGE_SIZE,
  listingFiltersToQuery,
  parseListingFilters,
  type ListingFilters,
  type ListingPage,
  type ListingSearchParams,
} from "@/lib/listings/types";
import { requirePublicPage } from "@/lib/public-site/guard";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Admin toggles the page off, admin expects it gone — not gone once whatever
 * prerender is currently cached happens to expire.
 */
export const dynamic = "force-dynamic";

/**
 * Metadata reads the config directly instead of going through the guard: a
 * redirect() thrown here aborts the metadata pass rather than the render, and
 * the page component's own requirePublicPage() is what gates the page anyway.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { properties } = await getPublicSiteConfig();
  return {
    title: properties.seo.title,
    description: properties.seo.description,
    openGraph: {
      title: properties.seo.ogTitle,
      description: properties.seo.ogDescription,
      type: "website",
      images: [properties.seo.ogImage],
    },
  };
}

/**
 * Falls back to the bundled demo portfolio only when the Property collection
 * has nothing publicly listable — a fresh install should not show an empty
 * marketing site. Filters are applied in memory here since there is no
 * database to push them to.
 */
function demoPage(filters: ListingFilters): ListingPage {
  const location = filters.location?.toLowerCase() ?? null;

  const matches = demoPublicListings.filter((listing) => {
    if (filters.beds != null) {
      const hit =
        filters.beds === 3
          ? listing.bedsMax >= 3
          : listing.bedsMin <= filters.beds && listing.bedsMax >= filters.beds;
      if (!hit) return false;
    }
    // The demo portfolio's address is one preformatted string, so the parts
    // the database matches separately are matched together here — near enough
    // for six placeholder homes, and it keeps the control honest.
    if (location && !`${listing.address} ${listing.name}`.toLowerCase().includes(location)) {
      return false;
    }
    if (filters.maxRent != null && listing.rentMin > filters.maxRent) return false;
    if (filters.homeType && listing.type !== filters.homeType) return false;
    if (filters.petsOnly && !listing.petsOk) return false;
    if (filters.availableOnly && !listing.availableNow) return false;
    if (filters.ids && !filters.ids.includes(listing.id)) return false;
    return true;
  });

  const sorted = [...matches].sort((a, b) => {
    if (filters.sort === "price-asc") return a.rentMin - b.rentMin;
    if (filters.sort === "price-desc") return b.rentMax - a.rentMax;
    return b.listedAt.localeCompare(a.listedAt);
  });

  const pageCount = Math.max(1, Math.ceil(sorted.length / LISTINGS_PAGE_SIZE));
  const page = Math.min(Math.max(1, filters.page), pageCount);

  return {
    listings: sorted.slice((page - 1) * LISTINGS_PAGE_SIZE, page * LISTINGS_PAGE_SIZE),
    total: sorted.length,
    totalUnits: sorted.reduce((sum, l) => sum + l.availableUnitCount, 0),
    page,
    pageCount,
  };
}

export default async function ListingsPage({
  searchParams,
}: {
  searchParams: Promise<ListingSearchParams>;
}) {
  const config = await requirePublicPage("properties");
  const { filters, savedOnly } = parseListingFilters(await searchParams);

  // Unlike the homepage rail, this page is the whole portfolio: a building with
  // every unit let still gets a card, marked occupied. Visitors who only want
  // what they can move into have the "Available now" filter for that.
  //
  // The facets are what the filter bar's pickers offer; they are cached and
  // independent of the search, so they ride along with it rather than after it.
  let [result, facets] = await Promise.all([
    queryPublicListings(filters, { includeOccupied: true }),
    getListingFacets(),
  ]);

  // A hand-edited ?page= past the end would otherwise render an empty grid
  // under a "no homes match your filters" message, which is not what happened.
  if (result.listings.length === 0 && result.total > 0 && filters.page > result.pageCount) {
    const query = listingFiltersToQuery(
      { ...filters, page: result.pageCount },
      savedOnly,
    );
    redirect(query ? `/properties?${query}` : "/properties");
  }
  // Keyed off the portfolio being empty rather than the *result* being empty:
  // filtering used to drop a fresh install straight to "no homes match your
  // filters", so every search from the hero on a new install looked broken.
  // The demo portfolio supplies the filter bar's options too, so the controls
  // are complete instead of half of them hiding for want of data.
  if (facets.propertyCount === 0) {
    result = demoPage(filters);
    facets = facetsFromListings(demoPublicListings);
  }

  return (
    <div
      className={cn(
        ...landingFontVariables,
        "min-h-screen w-full bg-mk-canvas text-[#1b1b1b] dark:text-[#e8ecf3]",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      <MarketingHeader active="Properties" />

      <div className="mx-auto flex max-w-[1440px] flex-col items-center">
        <ListingsBrowser
          result={result}
          filters={filters}
          facets={facets}
          savedOnly={savedOnly}
          copy={config.properties}
        />
        <MarketingFooter />
      </div>
    </div>
  );
}
