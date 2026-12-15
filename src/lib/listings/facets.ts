/**
 * PropertyPro - Public listing facets (server-side)
 *
 * The vocabulary the public filter controls are built from: which places the
 * portfolio actually covers, which home types it actually contains, and what
 * it actually costs. Every option the hero and the browser offer comes from
 * here, so a visitor can never pick a city, a type or a price band that
 * matches nothing — the commonest way a filter bar feels broken.
 *
 * This is a whole-collection scan, so it is deliberately NOT run per request:
 * the result changes only when the portfolio does, and a stale-by-minutes
 * suggestion list costs nothing (the search itself is always live). Two layers
 * of caching sit in front of it — `react.cache` collapses the several callers
 * within one render, and a process-level TTL covers the requests after it.
 */

import { cache } from "react";
import connectDB from "@/lib/mongodb";
import { Property } from "@/models";
import { BUILT_IN_PROPERTY_TYPES } from "@/lib/properties/property-config";
import { EMPTY_LISTING_FACETS, type ListingFacets } from "./types";

/**
 * How long a resolved set of facets is served before the collection is read
 * again. Long enough that a burst of homepage traffic costs one scan; short
 * enough that a newly added city shows up in the pickers while the admin is
 * still looking at the site.
 */
const FACETS_TTL_MS = 5 * 60 * 1000;

/**
 * Ceilings on the two lists. A `<datalist>` of a few hundred entries is still
 * a fast, keyboard-filterable control; a few thousand is a page-weight
 * problem. Past the cap, typing still finds the place — the server matches the
 * raw text, the list is only ever a shortcut.
 */
const MAX_LOCATIONS = 200;
const MAX_HOME_TYPES = 40;

const BUILT_IN_TYPE_LABELS = new Map(
  BUILT_IN_PROPERTY_TYPES.map((type) => [type.value, type.label]),
);

/** "multi_family" / "co-living" -> "Multi Family" / "Co Living". */
function typeLabel(value: string): string {
  return (
    BUILT_IN_TYPE_LABELS.get(value) ??
    value
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (character) => character.toUpperCase())
  );
}

interface CacheEntry {
  value: ListingFacets;
  expiresAt: number;
}

let entry: CacheEntry | null = null;
let inFlight: Promise<ListingFacets> | null = null;

/**
 * Facets over every property the public pages can reach — not just the ones
 * with something free.
 *
 * /properties lists fully occupied buildings too, so its controls have to be
 * able to reach them: a ladder topped out at the priciest AVAILABLE unit would
 * quietly hide a let penthouse from every price band, and a city with nothing
 * free would be missing from the suggestions that lead to it.
 */
async function loadFacets(): Promise<ListingFacets> {
  try {
    await connectDB();

    const [result] = await Property.aggregate([
      // `deletedAt` explicitly: aggregation bypasses the schema's soft-delete
      // query middleware, so omitting it would suggest deleted cities.
      { $match: { deletedAt: null, "units.0": { $exists: true } } },
      {
        $project: {
          _id: 0,
          type: 1,
          city: "$address.city",
          state: "$address.state",
          bedrooms: "$units.bedrooms",
          rentMin: { $min: "$units.rentAmount" },
          rentMax: { $max: "$units.rentAmount" },
        },
      },
      {
        $facet: {
          locations: [
            { $match: { city: { $nin: [null, ""] } } },
            {
              $group: {
                // Grouped case-insensitively so "portland" and "Portland" are
                // one suggestion, with the first spelling seen as the label.
                _id: {
                  city: { $toLower: { $trim: { input: "$city" } } },
                  state: { $toLower: { $trim: { input: { $ifNull: ["$state", ""] } } } },
                },
                city: { $first: { $trim: { input: "$city" } } },
                state: { $first: { $trim: { input: { $ifNull: ["$state", ""] } } } },
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1, city: 1 } },
            { $limit: MAX_LOCATIONS },
          ],
          homeTypes: [
            { $match: { type: { $nin: [null, ""] } } },
            { $group: { _id: "$type", count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $limit: MAX_HOME_TYPES },
          ],
          rent: [
            {
              $group: {
                _id: null,
                min: { $min: "$rentMin" },
                max: { $max: "$rentMax" },
              },
            },
          ],
          bedCounts: [
            { $unwind: "$bedrooms" },
            { $group: { _id: null, values: { $addToSet: "$bedrooms" } } },
          ],
          propertyCount: [{ $count: "value" }],
        },
      },
    ]);

    const locations: { label: string; count: number }[] = (
      result?.locations ?? []
    ).map((row: { city: string; state: string; count: number }) => ({
      label: [row.city, row.state].filter(Boolean).join(", "),
      count: row.count,
    }));

    const homeTypes = (result?.homeTypes ?? []).map(
      (row: { _id: string; count: number }) => ({
        value: row._id,
        label: typeLabel(row._id),
        count: row.count,
      }),
    );

    const rent = result?.rent?.[0];
    const bedCounts: number[] = (result?.bedCounts?.[0]?.values ?? [])
      .filter((value: unknown): value is number => typeof value === "number")
      .sort((a: number, b: number) => a - b);

    return {
      propertyCount: result?.propertyCount?.[0]?.value ?? 0,
      locations,
      homeTypes,
      bedCounts,
      rentMin: Number.isFinite(rent?.min) ? rent.min : 0,
      rentMax: Number.isFinite(rent?.max) ? rent.max : 0,
    };
  } catch (error) {
    console.error("getListingFacets error:", error);
    // Facets are decoration around a search that works without them: the
    // controls fall back to free text and an "any price" picker rather than
    // the page failing.
    return EMPTY_LISTING_FACETS;
  }
}

/**
 * Cached facets. `react.cache` dedupes within a render; the TTL entry below
 * spans requests, and concurrent misses share one query rather than each
 * launching a collection scan.
 */
export const getListingFacets = cache(async (): Promise<ListingFacets> => {
  const now = Date.now();
  if (entry && entry.expiresAt > now) return entry.value;
  if (inFlight) return inFlight;

  inFlight = loadFacets()
    .then((value) => {
      // An empty portfolio is never cached. It is the state a fresh install is
      // in while the admin adds their first property, it is what the public
      // pages fall back to the demo portfolio on, and re-reading an empty
      // collection costs nothing — so the real first listing appears the
      // moment it is saved rather than up to five minutes later.
      entry =
        value.propertyCount > 0
          ? { value, expiresAt: Date.now() + FACETS_TTL_MS }
          : null;
      return value;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
});
