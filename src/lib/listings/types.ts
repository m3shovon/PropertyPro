/**
 * PropertyPro - Public listing shapes (shared, dependency-free)
 *
 * Lives apart from `public-listings.ts` so client components can import the
 * types and display helpers without pulling mongoose into the browser bundle.
 *
 * The model is two-tier: a `PublicListing` is a *property* (what people
 * browse), and it carries the AVAILABLE `PublicUnit`s (what people actually
 * rent) plus a rollup summarising them. Cards read the rollup; the detail
 * page reads the units.
 */

export interface PublicUnit {
  /** Embedded unit subdocument `_id`. */
  id: string;
  unitNumber: string;
  /** Admin-configurable free string (see lib/properties/property-config.ts). */
  unitType: string;
  floor?: number;
  beds: number;
  baths: number;
  sqft: number;
  rent: number;
  deposit: number;
  /** ISO date, or null when the unit is ready immediately. */
  availableFrom: string | null;
  availableNow: boolean;
  /** Included parking spaces; 0 when parking isn't part of the lease. */
  parkingSpaces: number;
  images: string[];
  /**
   * Playable video tour for this unit — its own when it has one, otherwise the
   * building's. Absent when neither has a tour, which is what keeps the Video
   * Tour button off the page. See `lib/listings/video.ts`.
   */
  videoUrl?: string;
  /** Human-readable labels derived from the unit's boolean feature flags. */
  features: string[];
}

export interface UnitMixEntry {
  label: string;
  count: number;
}

/**
 * Property-level status, as the dashboard's own roll-up computes it.
 *
 * Spelled out as string literals rather than imported from `@/types` so this
 * module stays free of the mongoose-bound type barrel — the values are the
 * `PropertyStatus` enum's, and `public-listings.ts` derives them through the
 * shared truth table so the public site and the dashboard can never disagree.
 */
export type ListingStatus =
  | "available"
  | "occupied"
  | "maintenance"
  | "unavailable";

export interface PublicListing {
  /** Property `_id`. */
  id: string;
  name: string;
  address: string;
  type: string;
  description: string;
  image: string;
  images: string[];
  /** Playable building-level video tour, when the owner set one. */
  videoUrl?: string;
  amenities: string[];
  petsOk: boolean;
  /** ISO date the property was created — drives the "Newest" sort. */
  listedAt: string;

  // --- Rollup over `units` (the units that matched the active filters) ---
  availableUnitCount: number;
  totalUnitCount: number;
  rentMin: number;
  rentMax: number;
  bedsMin: number;
  bedsMax: number;
  bathsMin: number;
  bathsMax: number;
  sqftMin: number;
  sqftMax: number;
  /** True when at least one matched unit can be moved into today. */
  availableNow: boolean;
  unitMix: UnitMixEntry[];

  /**
   * Roll-up of the building's unit statuses, from the same truth table the
   * dashboard uses. Only load-bearing when `availableUnitCount` is 0, where it
   * is the difference between "every unit is leased", "the building is being
   * renovated" and "the free unit is already reserved" — three states the card
   * used to print as "Fully occupied" alike.
   */
  status: ListingStatus;

  /** AVAILABLE units only, cheapest first. Never contains tenant/lease data. */
  units: PublicUnit[];

  /**
   * Real map position, when the property has been geocoded. Undefined for
   * properties created before geocoding existed, or whose address Google could
   * not place — every map surface treats that as "no map" rather than pinning
   * 0,0.
   */
  coordinates?: { lat: number; lng: number };

  /**
   * Fallback price-pin position on the static map image, as percentages of
   * the pane. Only used for listings with no `coordinates`, so a partly
   * geocoded portfolio still renders something everywhere.
   */
  pin: { left: number; top: number };
}

export interface ListingFilters {
  /**
   * Free-text place query. Matched against the property's city, state, ZIP,
   * street and name — "Portland, OR" (the shape the suggestion list emits),
   * "97205" and "Silverwood" all work.
   */
  location: string | null;
  /** Ceiling on a unit's monthly rent. Filters units, not properties. */
  maxRent: number | null;
  /** Property type slug as stored on `Property.type`, e.g. "apartment". */
  homeType: string | null;
  /** Exact bedroom count — 0 is a studio — or 3 meaning "3 or more". */
  beds: 0 | 1 | 2 | 3 | null;
  petsOnly: boolean;
  availableOnly: boolean;
  /** Restrict to these property ids — backs the "Saved homes" toggle. */
  ids: string[] | null;
  sort: ListingSort;
  page: number;
}

export type BedsFilter = ListingFilters["beds"];

/**
 * The bedroom options, in one place, because the hero picker and the browser's
 * chips have to agree on both the values and their meaning: a chip labelled
 * "3 bd+" that posted `beds=3` while the hero's "3 bedrooms" posted the same
 * value would be two different promises behind one filter.
 */
export const BED_OPTIONS: { value: BedsFilter; label: string; short: string }[] = [
  { value: null, label: "Any bedrooms", short: "All" },
  { value: 0, label: "Studio", short: "Studio" },
  { value: 1, label: "1 bedroom", short: "1 bed" },
  { value: 2, label: "2 bedrooms", short: "2 bed" },
  { value: 3, label: "3+ bedrooms", short: "3 bed+" },
];

/**
 * Caps on the two free-form filters. `location` is interpolated into a regex
 * server-side (escaped, but still) and `maxRent` into an index range, so both
 * are bounded here rather than trusting whatever arrives in the query string.
 */
export const MAX_LOCATION_LENGTH = 80;
export const MAX_RENT_CEILING = 10_000_000;

/**
 * What the portfolio actually contains — the source for every option the
 * filter UI offers, so no control can suggest a city, a home type or a price
 * band that matches nothing.
 */
export interface ListingFacets {
  /**
   * Publicly listable properties in the collection. Zero is the signal that
   * this is a fresh install, which is what the demo-portfolio fallback keys
   * off — an empty *result* only means the visitor's filters excluded
   * everything.
   */
  propertyCount: number;
  /** "Portland, OR" style labels, the ones with the most homes first. */
  locations: { label: string; count: number }[];
  /** Property types present, as `{ value: slug, label: display }`. */
  homeTypes: { value: string; label: string; count: number }[];
  /** Distinct bedroom counts across every listable unit, ascending. */
  bedCounts: number[];
  /** Rent bounds across every listable unit; both 0 when there is nothing. */
  rentMin: number;
  rentMax: number;
}

export const EMPTY_LISTING_FACETS: ListingFacets = {
  propertyCount: 0,
  locations: [],
  homeTypes: [],
  bedCounts: [],
  rentMin: 0,
  rentMax: 0,
};

/**
 * The bedroom options the portfolio can actually satisfy. "Any" always stands;
 * "3 bd+" stands as soon as anything has three or more. An install with no
 * studios should not offer a Studio chip that lands on an empty page.
 *
 * An empty `bedCounts` means the facets never resolved (a database hiccup, or
 * a demo portfolio), and every option is offered rather than none.
 */
export function availableBedOptions(bedCounts: number[]) {
  if (bedCounts.length === 0) return BED_OPTIONS;
  return BED_OPTIONS.filter(
    (option) =>
      option.value === null ||
      (option.value === 3
        ? bedCounts.some((count) => count >= 3)
        : bedCounts.includes(option.value)),
  );
}

/**
 * Facets for a set of listings already in hand — the bundled demo portfolio a
 * fresh install falls back to, which never reaches the database facet query.
 *
 * Locations are deliberately left empty: a demo address is one preformatted
 * string with no city field to read, and a wrong suggestion is worse than
 * none. The box still takes free text, which is what the demo filter matches.
 */
export function facetsFromListings(listings: PublicListing[]): ListingFacets {
  if (listings.length === 0) return EMPTY_LISTING_FACETS;

  const homeTypes = new Map<string, number>();
  const bedCounts = new Set<number>();
  let rentMin = Infinity;
  let rentMax = 0;

  for (const listing of listings) {
    if (listing.type) {
      homeTypes.set(listing.type, (homeTypes.get(listing.type) ?? 0) + 1);
    }
    for (const unit of listing.units) bedCounts.add(unit.beds);
    rentMin = Math.min(rentMin, listing.rentMin);
    rentMax = Math.max(rentMax, listing.rentMax);
  }

  return {
    propertyCount: listings.length,
    locations: [],
    bedCounts: [...bedCounts].sort((a, b) => a - b),
    homeTypes: [...homeTypes.entries()]
      .sort(([, a], [, b]) => b - a)
      .map(([value, count]) => ({
        value,
        label: value.replace(/\b\w/g, (character) => character.toUpperCase()),
        count,
      })),
    rentMin: Number.isFinite(rentMin) ? rentMin : 0,
    rentMax,
  };
}

export type ListingSort = "newest" | "price-asc" | "price-desc";

export interface ListingPage {
  listings: PublicListing[];
  /** Matching properties across every page. */
  total: number;
  /**
   * Matching *rentable* units across every page — the real inventory figure.
   * Fully occupied properties count toward `total` but contribute nothing here.
   */
  totalUnits: number;
  page: number;
  pageCount: number;
}

export const LISTINGS_PAGE_SIZE = 6;

// ---------------------------------------------------------------------------
// URL <-> filter serialisation
//
// Filters live in the query string so results are server-rendered, shareable
// and back-button friendly. Both the server page and the browser component
// read and write them through these two functions.
// ---------------------------------------------------------------------------

export type ListingSearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * The "Saved homes" toggle carries the ids themselves, because saved homes
 * live in the visitor's own browser and the server has no other way to know
 * them. `saved=none` distinguishes "filtering by saved, nothing saved" from
 * "not filtering by saved" — the former must return no results.
 */
export const SAVED_EMPTY = "none";

/**
 * The hero's search bar is a plain GET form, so every field it owns arrives on
 * every search — `?location=&maxRent=&beds=` when the visitor filled none of
 * them in. Each reader below therefore has to treat "present but empty" as
 * "off"; `Number("")` is 0, which would silently turn an untouched bedroom
 * picker into a studio-only search.
 */
export function parseListingFilters(params: ListingSearchParams): {
  filters: ListingFilters;
  savedOnly: boolean;
} {
  const bedsRaw = first(params.beds)?.trim();
  const bedsNum = bedsRaw && /^\d+$/.test(bedsRaw) ? Number(bedsRaw) : NaN;
  const beds = bedsNum >= 0 && bedsNum <= 3 ? (bedsNum as BedsFilter) : null;

  // Collapsed whitespace so " Portland ,  OR " and "Portland, OR" are one
  // query, and capped so the regex the server builds from it stays bounded.
  const locationRaw = first(params.location)?.trim().replace(/\s+/g, " ") ?? "";
  const location = locationRaw
    ? locationRaw.slice(0, MAX_LOCATION_LENGTH)
    : null;

  const rentNum = Number(first(params.maxRent));
  const maxRent =
    Number.isFinite(rentNum) && rentNum > 0
      ? Math.min(Math.floor(rentNum), MAX_RENT_CEILING)
      : null;

  // Type slugs are lowercase and punctuation-free by construction
  // (property-config normalises them), so anything else is a hand-edited URL
  // and filters on nothing rather than reaching the database.
  const typeRaw = first(params.type)?.trim().toLowerCase() ?? "";
  const homeType = /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(typeRaw) ? typeRaw : null;

  const sortRaw = first(params.sort);
  const sort: ListingSort =
    sortRaw === "price-asc" || sortRaw === "price-desc" ? sortRaw : "newest";

  const savedRaw = first(params.saved);
  const savedOnly = savedRaw !== undefined;
  const ids = savedOnly
    ? savedRaw === SAVED_EMPTY
      ? []
      : savedRaw!.split(",").filter(Boolean)
    : null;

  const pageRaw = Number(first(params.page));

  return {
    filters: {
      location,
      maxRent,
      homeType,
      beds,
      petsOnly: first(params.pets) === "1",
      availableOnly: first(params.available) === "1",
      ids,
      sort,
      page: Number.isFinite(pageRaw) && pageRaw > 0 ? Math.floor(pageRaw) : 1,
    },
    savedOnly,
  };
}

export function listingFiltersToQuery(
  filters: ListingFilters,
  savedOnly: boolean,
): string {
  const params = new URLSearchParams();
  if (filters.location) params.set("location", filters.location);
  if (filters.maxRent) params.set("maxRent", String(filters.maxRent));
  if (filters.homeType) params.set("type", filters.homeType);
  // `beds != null` rather than a truthiness test: 0 is Studio, not "off".
  if (filters.beds != null) params.set("beds", String(filters.beds));
  if (filters.petsOnly) params.set("pets", "1");
  if (filters.availableOnly) params.set("available", "1");
  if (filters.sort !== "newest") params.set("sort", filters.sort);
  if (savedOnly) {
    params.set("saved", filters.ids?.length ? filters.ids.join(",") : SAVED_EMPTY);
  }
  if (filters.page > 1) params.set("page", String(filters.page));
  return params.toString();
}

/**
 * Is anything narrowing the portfolio right now? Sort and page are excluded —
 * neither hides a home — so this answers both "should Clear filters show?" and
 * "is an empty result the visitor's doing or an empty database?".
 */
export function hasActiveListingFilters(
  filters: ListingFilters,
  savedOnly = false,
): boolean {
  return Boolean(
    filters.location ||
      filters.maxRent ||
      filters.homeType ||
      filters.beds != null ||
      filters.petsOnly ||
      filters.availableOnly ||
      savedOnly,
  );
}

/** Everything `hasActiveListingFilters` looks at, back to its off position. */
export const CLEARED_FILTERS = {
  location: null,
  maxRent: null,
  homeType: null,
  beds: null,
  petsOnly: false,
  availableOnly: false,
} satisfies Partial<ListingFilters>;

// ---------------------------------------------------------------------------
// Price ladder
// ---------------------------------------------------------------------------

/** Rent increments people actually think in. */
const LADDER_STEPS = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000];

/**
 * Max-price options derived from the rents the portfolio really has, rather
 * than a hardcoded $1k–$5k ladder that would offer six dead options to a
 * student-housing operator and stop short of the first unit for a luxury one.
 *
 * Every value is a step boundary at or above the cheapest unit, and the last
 * one always clears the priciest, so no option in the list can return nothing
 * and the top of the list never hides inventory.
 */
export function priceLadder(rentMin: number, rentMax: number, count = 6): number[] {
  if (!Number.isFinite(rentMin) || !Number.isFinite(rentMax) || rentMax <= 0) {
    return [];
  }

  const low = Math.max(0, Math.min(rentMin, rentMax));
  // The second term keeps a portfolio where every unit rents for the same
  // amount from collapsing to a zero step.
  const rawStep = Math.max((rentMax - low) / count, rentMax / (count * 2));
  const step = LADDER_STEPS.find((value) => value >= rawStep) ?? LADDER_STEPS.at(-1)!;

  const values: number[] = [];
  for (
    // Never start at 0: a "$0" option is a control that matches nothing.
    let value = Math.max(step, Math.ceil(low / step) * step);
    value < rentMax && values.length < count - 1;
    value += step
  ) {
    values.push(value);
  }
  values.push(Math.ceil(rentMax / step) * step);

  return [...new Set(values)];
}

// ---------------------------------------------------------------------------
// Display helpers — one place so cards, the detail page and the map agree.
// ---------------------------------------------------------------------------

export const formatPrice = (price: number) => `$${Math.round(price).toLocaleString("en-US")}`;

export const formatSqft = (sqft: number) => `${Math.round(sqft).toLocaleString("en-US")} sqft`;

/**
 * Collapses a min/max pair to a single value when they match — a six-unit
 * building where every unit rents for $1,800 should read "$1,800", not
 * "$1,800–$1,800".
 */
function range(min: number, max: number, format: (value: number) => string): string {
  return min === max ? format(min) : `${format(min)}–${format(max)}`;
}

export const rentRange = (listing: PublicListing) =>
  range(listing.rentMin, listing.rentMax, formatPrice);

export const sqftRange = (listing: PublicListing) =>
  listing.sqftMin === listing.sqftMax
    ? formatSqft(listing.sqftMin)
    : `${Math.round(listing.sqftMin).toLocaleString("en-US")}–${formatSqft(listing.sqftMax)}`;

export const bedRange = (listing: PublicListing) => {
  const value = range(listing.bedsMin, listing.bedsMax, (n) => `${n}`);
  const plural = listing.bedsMax === 1 && listing.bedsMin === 1 ? "Bed" : "Beds";
  return `${value} ${plural}`;
};

export const bathRange = (listing: PublicListing) => {
  const value = range(listing.bathsMin, listing.bathsMax, (n) => `${n}`);
  const plural =
    listing.bathsMax === 1 && listing.bathsMin === 1 ? "Bath" : "Baths";
  return `${value} ${plural}`;
};

/** Bedroom-count label used by the unit-mix chips and the unit picker. */
export const bedroomLabel = (beds: number) =>
  beds === 0 ? "Studio" : `${beds} bd`;

/**
 * Nothing in the building can be rented right now. Such a property is still
 * browsable — its rollup then summarises every unit, and `units` is empty.
 *
 * Named for what it actually tests. It used to be `isFullyOccupied`, which was
 * a guess: a building can have nothing to rent because it is let, because it is
 * being renovated, or because its free unit is already spoken for.
 */
export const hasNothingAvailable = (listing: PublicListing) =>
  listing.availableUnitCount === 0;

/**
 * Why nothing can be rented — the badge's word, the card's phrase and the
 * booking column's sentence for one state, so the three cannot drift apart.
 *
 * `available` is reachable: a building whose only free unit is held by a lease
 * out for signature rolls up as available while offering nothing to take.
 */
const UNAVAILABLE_COPY: Record<
  ListingStatus,
  { short: string; long: string; note: string }
> = {
  available: {
    short: "Reserved",
    long: "Reserved",
    note: "The homes here are reserved right now",
  },
  occupied: {
    short: "Occupied",
    long: "Fully occupied",
    note: "Every unit is leased right now",
  },
  maintenance: {
    short: "Maintenance",
    long: "Under maintenance",
    note: "Every unit is off the market for maintenance",
  },
  unavailable: {
    short: "Unavailable",
    long: "Not available",
    note: "Nothing here is available right now",
  },
};

/** The three voices of "nothing to rent here", keyed off the roll-up status. */
export const unavailableCopy = (listing: PublicListing) =>
  UNAVAILABLE_COPY[listing.status] ?? UNAVAILABLE_COPY.unavailable;

/**
 * Card availability text. On a multi-unit property the inventory count is the
 * more useful signal than a bare "Available", so it wins.
 */
export const availabilityLabel = (listing: PublicListing) => {
  if (hasNothingAvailable(listing)) return unavailableCopy(listing).long;
  if (listing.availableUnitCount > 1) {
    return `${listing.availableUnitCount} units available`;
  }
  return listing.availableNow ? "Available" : "Available soon";
};

export const isMultiUnit = (listing: PublicListing) =>
  listing.availableUnitCount > 1;

/** Groups matched units by bedroom count — "Studio · 2", "1 bd · 3". */
export function buildUnitMix(units: PublicUnit[]): UnitMixEntry[] {
  const counts = new Map<number, number>();
  for (const unit of units) {
    counts.set(unit.beds, (counts.get(unit.beds) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([beds, count]) => ({ label: bedroomLabel(beds), count }));
}

/**
 * Deterministic pseudo-position on the static map image, for listings that
 * have no geocoded `coordinates` (pre-geocoding properties, or an address
 * Google could not place). Derived from the property id so it is stable
 * across renders and SSR and the client agree.
 */
export function pinFor(id: string): { left: number; top: number } {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return {
    left: 8 + ((hash >>> 3) % 70),
    top: 12 + (hash % 78),
  };
}
