/**
 * PropertyPro - Public Listings (server-side)
 *
 * Resolves publicly-viewable rental listings from the real Property
 * collection, WITHOUT authentication. Backs the marketing homepage, the
 * public listings browser and the public listing detail page.
 *
 * Two-tier model: a listing is a *property*, and it carries its AVAILABLE
 * *units* plus a rollup (rent/bed/bath/sqft ranges, inventory count) computed
 * over the units that matched the caller's filters. Cards read the rollup;
 * the detail page reads the units.
 *
 * Only display-safe fields are exposed — no ownerId/managerId, no tenant or
 * lease references, no internal notes, no financials beyond a unit's own rent
 * and deposit.
 */

import { cache } from "react";
import mongoose, { PipelineStage } from "mongoose";
import connectDB from "@/lib/mongodb";
import { Property } from "@/models";
import { PropertyStatus, IAddress, IEmbeddedUnit, IAmenity } from "@/types";
import { calculatePropertyStatusFromUnits } from "@/lib/leases/lifecycle-algorithms";
import { getPendingReservedUnitIds } from "@/lib/leases/unit-availability";
import {
  buildUnitMix,
  pinFor,
  LISTINGS_PAGE_SIZE,
  type ListingFilters,
  type ListingPage,
  type ListingSort,
  type ListingStatus,
  type PublicListing,
  type PublicUnit,
} from "./types";
import { isPlayableVideoUrl } from "./video";

export type {
  PublicListing,
  PublicUnit,
  ListingFilters,
  ListingPage,
} from "./types";

// Reused as placeholder art for properties that don't have uploaded photos
// yet — same pool the previous demo dataset drew from.
const FALLBACK_IMAGES = [
  "/landing/listing-1.jpg",
  "/landing/listing-2.jpg",
  "/landing/listing-3.jpg",
  "/landing/listing-4.jpg",
  "/landing/listing-5.jpg",
  "/landing/listing-6.jpg",
  "/landing/listing-7.jpg",
  "/landing/listing-8.jpg",
  "/landing/listing-9.jpg",
  "/landing/listing-10.jpg",
  "/landing/listing-11.jpg",
];

function fallbackImage(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_IMAGES[hash % FALLBACK_IMAGES.length];
}

function formatAddress(address: IAddress | undefined): string {
  if (!address) return "";
  const cityStateZip = [address.city, address.state, address.zipCode]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
  return [address.street?.trim(), cityStateZip].filter(Boolean).join(", ");
}

// ---------------------------------------------------------------------------
// Unit feature labels
// ---------------------------------------------------------------------------

const UNIT_FEATURE_LABELS: { key: keyof IEmbeddedUnit; label: string }[] = [
  { key: "inUnitLaundry", label: "In-unit laundry" },
  { key: "dishwasher", label: "Dishwasher" },
  { key: "centralAir", label: "Central A/C" },
  { key: "hardwoodFloors", label: "Hardwood floors" },
  { key: "balcony", label: "Balcony" },
  { key: "patio", label: "Patio" },
  { key: "garden", label: "Garden" },
  { key: "fireplace", label: "Fireplace" },
  { key: "walkInClosets", label: "Walk-in closets" },
  { key: "ceilingFans", label: "Ceiling fans" },
];

const PARKING_LABELS: Record<string, string> = {
  garage: "Garage parking",
  covered: "Covered parking",
  street: "Street parking",
  open: "Parking included",
};

const UTILITY_LABELS: Record<string, string> = {
  water: "Water included",
  gas: "Gas included",
  electricity: "Electricity included",
  internet: "Internet included",
  cable: "Cable included",
  heating: "Heating included",
  cooling: "Cooling included",
  trash: "Trash included",
  sewer: "Sewer included",
};

function unitFeatures(unit: Record<string, unknown>): string[] {
  const features = UNIT_FEATURE_LABELS.filter(({ key }) => unit[key] === true).map(
    ({ label }) => label,
  );

  const parking = unit.parking as IEmbeddedUnit["parking"] | undefined;
  if (parking?.included) {
    features.push(PARKING_LABELS[parking.type ?? "open"] ?? "Parking included");
  }

  const utilities = unit.utilities as Record<string, string> | undefined;
  if (utilities) {
    for (const [key, label] of Object.entries(UTILITY_LABELS)) {
      if (utilities[key] === "included") features.push(label);
    }
  }

  return features;
}

// ---------------------------------------------------------------------------
// Mappers — the security boundary. Never spread a raw unit subdocument: it
// carries currentTenantId, currentLeaseId, internal notes and attachments.
// ---------------------------------------------------------------------------

/**
 * A stored `videoUrl` only reaches the public shape if the player can open it.
 * Links predate the validation (or were written straight into the database),
 * so the read path is where "has a video tour" is finally decided — the button
 * on the page and the modal behind it then cannot disagree.
 */
function playableVideoUrl(raw: unknown): string | undefined {
  return typeof raw === "string" && isPlayableVideoUrl(raw) ? raw.trim() : undefined;
}

function isAvailableNow(availableFrom: unknown): boolean {
  if (!availableFrom) return true;
  return new Date(availableFrom as string) <= new Date();
}

function toPublicUnit(
  unit: Record<string, any>,
  propertyImages: string[],
  propertyId: string,
  propertyVideoUrl?: string,
): PublicUnit {
  const images = [...(unit.images ?? []), ...propertyImages].filter(Boolean);
  const availableFrom = unit.availableFrom
    ? new Date(unit.availableFrom).toISOString()
    : null;
  const parking = unit.parking as IEmbeddedUnit["parking"] | undefined;

  return {
    id: unit._id?.toString() ?? `${propertyId}-${unit.unitNumber}`,
    unitNumber: unit.unitNumber,
    unitType: unit.unitType,
    floor: typeof unit.floor === "number" ? unit.floor : undefined,
    beds: unit.bedrooms,
    baths: unit.bathrooms,
    sqft: unit.squareFootage,
    rent: unit.rentAmount,
    deposit: unit.securityDeposit,
    availableFrom,
    availableNow: isAvailableNow(unit.availableFrom),
    // A unit can be marked as including parking without a space count; treat
    // that as one space rather than reporting "0 parking" on the specs bar.
    parkingSpaces: parking?.included ? (parking.spaces || 1) : 0,
    images: images.length > 0 ? images : [fallbackImage(propertyId)],
    // The unit's own walkthrough beats the building's, but one tour of the
    // building is still a tour of this unit — better than no button at all.
    videoUrl: playableVideoUrl(unit.videoUrl) ?? propertyVideoUrl,
    features: unitFeatures(unit),
  };
}

/**
 * Builds a listing from a property document plus the units the rollup should
 * summarise. Every range is computed over `rollupUnits`, not over all units —
 * otherwise a "$1,500 max" filter would produce a card reading
 * "$1,200–$4,000".
 *
 * `availableCount` is passed separately because the two can diverge. A fully
 * occupied building rolls up its whole inventory, so its card still prints a
 * rent span and a bed/bath range rather than blanks, while reporting nothing
 * to rent and exposing an empty `units` array — no dead unit page is ever
 * linked, and the picker falls through to its "all units leased" state.
 */
/**
 * Does this property take pets?
 *
 * Word-boundary match so "Carpet" and "Carpeted floors" no longer read as a pet
 * policy the way a bare /pet/i did. Exported because the rental checkout has to
 * enforce the same answer the listing page displayed — a page saying "Pets OK"
 * over a server that rejects a cat is worse than either alone.
 */
export function derivePetsOk(amenities: { name?: string }[] = []): boolean {
  return amenities.some((amenity) => /\bpets?\b/i.test(amenity?.name ?? ""));
}

function toPublicListing(
  property: Record<string, any>,
  rollupUnits: Record<string, any>[],
  availableCount: number = rollupUnits.length,
): PublicListing | null {
  if (rollupUnits.length === 0) return null;

  // Through the dashboard's own truth table, over the WHOLE building rather
  // than the rollup pool — "why is there nothing to rent here" is a fact about
  // the property, not about the units a visitor's filters happened to match.
  const status = calculatePropertyStatusFromUnits(
    property.unitStatuses ??
      (property.units ?? []).map((unit: Record<string, any>) => unit?.status),
    PropertyStatus.AVAILABLE,
  ) as ListingStatus;

  const id = property._id.toString();
  const propertyImages: string[] = (property.images ?? []).filter(Boolean);
  const amenities: IAmenity[] = property.amenities ?? [];
  const videoUrl = playableVideoUrl(property.videoUrl);
  const units = rollupUnits
    .map((unit) => toPublicUnit(unit, propertyImages, id, videoUrl))
    .sort((a, b) => a.rent - b.rent);

  const rents = units.map((unit) => unit.rent);
  const beds = units.map((unit) => unit.beds);
  const baths = units.map((unit) => unit.baths);
  const sqfts = units.map((unit) => unit.sqft);

  // The building's OWN photos. Deliberately not the units' as well: this list
  // also backs `image` (the card thumbnail and the OG image), and a unit page
  // reads it to fill out its gallery — pulling siblings in here would put 3A's
  // kitchen on 2B's page. The property detail page composes the full set from
  // `images` + `units` itself, which is the one place that wants everything.
  const images =
    propertyImages.length > 0
      ? propertyImages
      : units.flatMap((unit) => unit.images).filter(Boolean);

  const petsOk = derivePetsOk(amenities);

  // Only a fully-formed numeric pair is publishable — a half-written or
  // NaN coordinate would silently pin the map at 0,0 in the Atlantic.
  const rawCoordinates = property.address?.coordinates;
  const coordinates =
    typeof rawCoordinates?.lat === "number" &&
    typeof rawCoordinates?.lng === "number" &&
    Number.isFinite(rawCoordinates.lat) &&
    Number.isFinite(rawCoordinates.lng)
      ? { lat: rawCoordinates.lat, lng: rawCoordinates.lng }
      : undefined;

  return {
    id,
    name: property.name,
    address: formatAddress(property.address),
    type: property.type,
    description:
      property.description?.trim() ||
      `A ${property.type} in ${property.address?.city ?? "the area"}, ${
        property.address?.state ?? ""
      }.`.trim(),
    image: images[0] ?? fallbackImage(id),
    images: images.length > 0 ? images : [fallbackImage(id)],
    // The building's own tour, or — on a single-unit property, whose page has
    // no unit-level gallery — the one unit's, which is the same walkthrough.
    videoUrl: videoUrl ?? units.find((unit) => unit.videoUrl)?.videoUrl,
    amenities: amenities.map((amenity) => amenity.name).filter(Boolean),
    petsOk,
    listedAt: new Date(property.createdAt ?? Date.now()).toISOString(),

    availableUnitCount: availableCount,
    totalUnitCount: property.totalUnitCount ?? property.units?.length ?? units.length,
    rentMin: Math.min(...rents),
    rentMax: Math.max(...rents),
    bedsMin: Math.min(...beds),
    bedsMax: Math.max(...beds),
    bathsMin: Math.min(...baths),
    bathsMax: Math.max(...baths),
    sqftMin: Math.min(...sqfts),
    sqftMax: Math.max(...sqfts),
    availableNow: availableCount > 0 && units.some((unit) => unit.availableNow),
    unitMix: buildUnitMix(units),
    status,

    units: availableCount > 0 ? units : [],
    coordinates,
    pin: pinFor(id),
  };
}

// ---------------------------------------------------------------------------
// Filter builders
//
// A property is read through two unit pools:
//
//   available — what a visitor can actually rent (status AVAILABLE, not held
//               by a lease out for signature, plus the move-in filter when it
//               is on). Drives `units`, the unit picker and every inventory
//               count.
//   summary   — every unit that is still part of the offer (anything but
//               UNAVAILABLE), narrowed by the unit-level filters (bedrooms,
//               rent). Used as the rollup source for a building with nothing
//               free, so its card can still print a rent span and a bed/bath
//               range — one drawn from homes that are actually let rather than
//               from units the owner has withdrawn.
//
// A building with no summary units left is dropped from the results entirely,
// which is what makes "set every unit to Unavailable" the delisting gesture it
// reads as in the dashboard.
//
// Each predicate has to be expressed twice — once in query syntax for
// $elemMatch, once as an aggregation expression for $filter. They must stay in
// sync, which is why they're built side by side from one input.
// ---------------------------------------------------------------------------

/**
 * The filters that describe a UNIT rather than a building — bedrooms and rent.
 * Both pools apply them, so a "$2,000 max" search narrows a fully occupied
 * building's rollup to its sub-$2,000 units instead of advertising the penthouse.
 *
 * Query syntax, for $elemMatch. Empty object when neither filter is on.
 *
 * Exported with its twin below only so a test can hold them against each other:
 * they encode one predicate in two dialects, and nothing but a test notices
 * when a filter is added to one and forgotten in the other.
 */
export function unitQuery(filters: ListingFilters): Record<string, unknown> {
  const match: Record<string, unknown> = {};

  // `!= null` throughout: bedrooms 0 is Studio, a filter, not "off".
  if (filters.beds != null) {
    match.bedrooms = filters.beds === 3 ? { $gte: 3 } : filters.beds;
  }
  if (filters.maxRent != null) {
    match.rentAmount = { $lte: filters.maxRent };
  }

  return match;
}

/** The same predicates as aggregation expressions, for $filter. */
export function unitConditions(
  filters: ListingFilters,
): Record<string, unknown>[] {
  const conditions: Record<string, unknown>[] = [];

  if (filters.beds != null) {
    conditions.push(
      filters.beds === 3
        ? { $gte: ["$$unit.bedrooms", 3] }
        : { $eq: ["$$unit.bedrooms", filters.beds] },
    );
  }
  if (filters.maxRent != null) {
    conditions.push({ $lte: ["$$unit.rentAmount", filters.maxRent] });
  }

  return conditions;
}

/**
 * Available-pool conditions in query syntax, for $elemMatch.
 *
 * $elemMatch is mandatory here: `{ "units.status": "available",
 * "units.bedrooms": 2 }` matches a property where one unit is available and a
 * *different* unit has 2 bedrooms.
 */
function availableElemMatch(
  filters: ListingFilters,
  now: Date,
  reservedUnitIds: unknown[],
) {
  const match: Record<string, unknown> = {
    status: PropertyStatus.AVAILABLE,
    ...unitQuery(filters),
  };

  if (reservedUnitIds.length > 0) {
    match._id = { $nin: reservedUnitIds };
  }

  if (filters.availableOnly) {
    match.$or = [
      { availableFrom: { $exists: false } },
      { availableFrom: null },
      { availableFrom: { $lte: now } },
    ];
  }

  return match;
}

// A missing `availableFrom` compares equal to null in aggregation, so this
// covers "no date set" and "date already passed" in one expression.
const availableNowExpr = {
  $or: [
    { $eq: ["$$unit.availableFrom", null] },
    { $lte: ["$$unit.availableFrom", "$$NOW"] },
  ],
};

/** The same conditions as an aggregation expression, for $filter. */
function availableFilterExpr(filters: ListingFilters, reservedUnitIds: unknown[]) {
  const conditions: Record<string, unknown>[] = [
    { $eq: ["$$unit.status", PropertyStatus.AVAILABLE] },
    ...unitConditions(filters),
  ];

  // A unit whose lease is out for signature keeps its AVAILABLE status by
  // design (see evaluateUnitOccupancyPolicy), so status alone would advertise a
  // home that is already spoken for — and the checkout behind it would take a
  // second application for it.
  if (reservedUnitIds.length > 0) {
    conditions.push({ $not: [{ $in: ["$$unit._id", reservedUnitIds] }] });
  }

  if (filters.availableOnly) {
    conditions.push(availableNowExpr);
  }

  return { $and: conditions };
}

/**
 * Summary-pool conditions, for $filter. Everything the owner still offers —
 * a let or under-maintenance unit belongs in the card's rent span, a withdrawn
 * one does not.
 */
function summaryFilterExpr(filters: ListingFilters) {
  return {
    $and: [
      { $ne: ["$$unit.status", PropertyStatus.UNAVAILABLE] },
      ...unitConditions(filters),
    ],
  };
}

// ---------------------------------------------------------------------------
// Location
// ---------------------------------------------------------------------------

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Place query -> property conditions.
 *
 * "Portland, OR" — the shape the suggestion list emits — is matched as a city
 * AND a state, so it cannot drag in Portland, Maine. Anything else is tried
 * against every part of the address plus the building's own name, because a
 * visitor typing "97205", "Oregon" or "Silverwood" means all three as "here".
 *
 * City/state/ZIP are anchored, so "Port" finds Portland but not Newport —
 * the match stays predictable. (Anchoring does not buy an index scan here:
 * the case-insensitive flag rules that out either way, and the pipeline is
 * already reading each property's units to build its rollup.) Street and name
 * are contains-matches, since nobody types a house number first.
 */
function locationConditions(location: string): Record<string, unknown>[] {
  const [head, tail] = location.split(",").map((part) => part.trim());
  if (!head) return [];

  const anchored = (value: string) => ({
    $regex: `^${escapeRegex(value)}`,
    $options: "i",
  });
  const contains = (value: string) => ({
    $regex: escapeRegex(value),
    $options: "i",
  });

  if (tail) {
    return [{ "address.city": anchored(head), "address.state": anchored(tail) }];
  }

  const conditions: Record<string, unknown>[] = [
    { "address.city": anchored(head) },
    { "address.state": anchored(head) },
    { "address.zipCode": anchored(head) },
  ];

  // The contains-matches need something substantial to match on. "OR" is a
  // state, but as a substring it is also Northgate, Orchard and Corner Lofts,
  // and those results read as the filter being ignored.
  if (head.length >= 3) {
    conditions.push({ "address.street": contains(head) }, { name: contains(head) });
  }

  return conditions;
}

function sortStage(sort: ListingSort): Record<string, 1 | -1> {
  // Both directions sort on `rentMin` — the number the card actually prints —
  // so a sorted list also *looks* sorted. Sorting descending on `rentMax`
  // would rank "$1,000–$2,650" above "$2,550" and read as broken.
  //
  // `_id` is a stable tiebreak so pagination can't repeat or drop a row when
  // two properties share a createdAt or a rent.
  switch (sort) {
    case "price-asc":
      return { rentMin: 1, _id: 1 };
    case "price-desc":
      return { rentMin: -1, _id: -1 };
    default:
      return { createdAt: -1, _id: -1 };
  }
}

/** Public unit fields, whitelisted at the database rather than in Node. */
const UNIT_PROJECTION = {
  _id: "$$unit._id",
  unitNumber: "$$unit.unitNumber",
  unitType: "$$unit.unitType",
  floor: "$$unit.floor",
  bedrooms: "$$unit.bedrooms",
  bathrooms: "$$unit.bathrooms",
  squareFootage: "$$unit.squareFootage",
  rentAmount: "$$unit.rentAmount",
  securityDeposit: "$$unit.securityDeposit",
  availableFrom: "$$unit.availableFrom",
  images: "$$unit.images",
  videoUrl: "$$unit.videoUrl",
  balcony: "$$unit.balcony",
  patio: "$$unit.patio",
  garden: "$$unit.garden",
  dishwasher: "$$unit.dishwasher",
  inUnitLaundry: "$$unit.inUnitLaundry",
  hardwoodFloors: "$$unit.hardwoodFloors",
  fireplace: "$$unit.fireplace",
  walkInClosets: "$$unit.walkInClosets",
  centralAir: "$$unit.centralAir",
  ceilingFans: "$$unit.ceilingFans",
  parking: "$$unit.parking",
  utilities: "$$unit.utilities",
} as const;

export const DEFAULT_FILTERS: ListingFilters = {
  location: null,
  maxRent: null,
  homeType: null,
  beds: null,
  petsOnly: false,
  availableOnly: false,
  ids: null,
  sort: "newest",
  page: 1,
};

export interface QueryListingsOptions {
  pageSize?: number;
  /**
   * Also return properties with nothing currently rentable. The public browser
   * turns this on so its list is the whole portfolio; the homepage rail leaves
   * it off so marketing only advertises what can actually be leased.
   *
   * Ignored while the "available now" filter is on — a fully occupied building
   * cannot satisfy a move-in-today request.
   */
  includeOccupied?: boolean;
}

/**
 * Filtered, sorted, paginated listings.
 *
 * Note the explicit `deletedAt: null` — `PropertySchema.pre(/^find/)` only
 * applies the soft-delete guard to find queries, and aggregation bypasses it
 * entirely, so omitting it would resurrect deleted properties on the public
 * site.
 */
export async function queryPublicListings(
  input: Partial<ListingFilters> = {},
  { pageSize = LISTINGS_PAGE_SIZE, includeOccupied = false }: QueryListingsOptions = {},
): Promise<ListingPage> {
  const filters: ListingFilters = { ...DEFAULT_FILTERS, ...input };
  const page = Math.max(1, filters.page);
  const occupiedVisible = includeOccupied && !filters.availableOnly;
  const empty: ListingPage = {
    listings: [],
    total: 0,
    totalUnits: 0,
    page: 1,
    pageCount: 1,
  };

  try {
    await connectDB();

    const now = new Date();
    // Deals in flight, portfolio-wide. Small by nature and read once per
    // request, rather than joined per row: the alternative is a $lookup into
    // the Lease collection for every property the filters match, before
    // pagination has narrowed anything down.
    const reservedUnitIds = await getPendingReservedUnitIds();
    const propertyMatch: Record<string, unknown> = { deletedAt: null };

    if (occupiedVisible) {
      // Any unit matching the unit-level filters keeps the property in view,
      // whatever its status, so a fully let building still gets a card.
      const unitMatch = unitQuery(filters);
      if (Object.keys(unitMatch).length > 0) {
        propertyMatch.units = { $elemMatch: unitMatch };
      } else {
        propertyMatch["units.0"] = { $exists: true };
      }
    } else {
      propertyMatch.units = {
        $elemMatch: availableElemMatch(filters, now, reservedUnitIds),
      };
    }

    if (filters.petsOnly) {
      propertyMatch["amenities.name"] = { $regex: "\\bpets?\\b", $options: "i" };
    }

    if (filters.homeType) {
      propertyMatch.type = filters.homeType;
    }

    if (filters.location) {
      const conditions = locationConditions(filters.location);
      // A location that reduces to nothing (a lone comma) filters on nothing
      // rather than matching the whole portfolio through an empty $or, which
      // MongoDB rejects outright.
      if (conditions.length > 0) propertyMatch.$or = conditions;
    }

    if (filters.ids) {
      const objectIds = filters.ids
        .filter((id) => mongoose.isValidObjectId(id))
        .map((id) => new mongoose.Types.ObjectId(id));
      if (objectIds.length === 0) return empty;
      propertyMatch._id = { $in: objectIds };
    }

    const allUnitsExpr = { $ifNull: ["$units", []] };

    const pipeline: PipelineStage[] = [
      { $match: propertyMatch },
      {
        $addFields: {
          availableUnits: {
            $filter: {
              input: allUnitsExpr,
              as: "unit",
              cond: availableFilterExpr(filters, reservedUnitIds),
            },
          },
          summaryUnits: !occupiedVisible
            ? []
            : {
                $filter: {
                  input: allUnitsExpr,
                  as: "unit",
                  cond: summaryFilterExpr(filters),
                },
              },
        },
      },
      // A second stage because $addFields cannot read a field it is adding.
      {
        $addFields: {
          availableUnitCount: { $size: "$availableUnits" },
          // Nothing free falls back to what the building still offers, so the
          // card summarises real numbers instead of rendering blanks. When
          // anything is free the two pools are the same set.
          matchedUnits: {
            $cond: [
              { $gt: [{ $size: "$availableUnits" }, 0] },
              "$availableUnits",
              "$summaryUnits",
            ],
          },
        },
      },
      // $elemMatch already guarantees at least one hit, but $filter is the
      // authority on what the card summarises — keep them provably aligned.
      // This is also what drops a building with nothing left to summarise: one
      // whose every unit is withdrawn, or whose only free unit is reserved.
      { $match: { "matchedUnits.0": { $exists: true } } },
      {
        $addFields: {
          rentMin: { $min: "$matchedUnits.rentAmount" },
          rentMax: { $max: "$matchedUnits.rentAmount" },
          totalUnitCount: { $size: allUnitsExpr },
        },
      },
      {
        $facet: {
          rows: [
            { $sort: sortStage(filters.sort) },
            { $skip: (page - 1) * pageSize },
            { $limit: pageSize },
            {
              $project: {
                name: 1,
                description: 1,
                type: 1,
                address: 1,
                images: 1,
                videoUrl: 1,
                amenities: 1,
                createdAt: 1,
                totalUnitCount: 1,
                availableUnitCount: 1,
                // Statuses only — the roll-up needs the whole building, and a
                // status is not something the whitelist has to protect.
                unitStatuses: "$units.status",
                matchedUnits: {
                  $map: {
                    input: "$matchedUnits",
                    as: "unit",
                    in: UNIT_PROJECTION,
                  },
                },
              },
            },
          ],
          total: [{ $count: "value" }],
          totalUnits: [
            { $group: { _id: null, value: { $sum: "$availableUnitCount" } } },
          ],
        },
      },
    ];

    const [result] = await Property.aggregate(pipeline);
    const rows: Record<string, any>[] = result?.rows ?? [];
    const total: number = result?.total?.[0]?.value ?? 0;
    const totalUnits: number = result?.totalUnits?.[0]?.value ?? 0;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));

    return {
      listings: rows
        .map((row) =>
          toPublicListing(row, row.matchedUnits ?? [], row.availableUnitCount ?? 0),
        )
        .filter((listing): listing is PublicListing => listing !== null),
      total,
      totalUnits,
      page: Math.min(page, pageCount),
      pageCount,
    };
  } catch (error) {
    console.error("queryPublicListings error:", error);
    return empty;
  }
}

/**
 * Latest publicly-listable properties (at least one AVAILABLE unit), newest
 * first. Used by the homepage grid and as the "nearby" pool on the detail page.
 */
export const getPublicListings = cache(
  async (limit = 24): Promise<PublicListing[]> => {
    const { listings } = await queryPublicListings({}, { pageSize: limit });
    return listings;
  },
);

/**
 * Single property lookup for the public detail page, by Mongo _id.
 *
 * Uses `findById` rather than the aggregation so the soft-delete query
 * middleware applies automatically. Units are whitelisted in `toPublicUnit`.
 */
export const getPublicListingById = cache(
  async (id: string): Promise<PublicListing | null> => {
    if (!mongoose.isValidObjectId(id)) return null;

    try {
      await connectDB();

      const property = await Property.findById(id)
        .select(
          "name description type address units images videoUrl amenities totalUnits createdAt",
        )
        .lean<Record<string, any>>();
      if (!property) return null;

      const allUnits: Record<string, any>[] = property.units ?? [];
      // Same subtraction the browse query makes, through the same helper: a
      // unit held by a lease out for signature is not one this page may offer,
      // and `getPublicUnit` resolves through here — so its checkout URL stops
      // resolving at the same moment its card stops advertising it.
      const reserved = new Set(
        (await getPendingReservedUnitIds([property._id ?? id])).map(String),
      );
      const available = allUnits.filter(
        (unit) =>
          unit.status === PropertyStatus.AVAILABLE &&
          !reserved.has(String(unit._id)),
      );

      // A property whose units are all occupied still has a page — it is
      // reachable from the browser and from bookmarked URLs. Summarising the
      // whole building keeps the rent and spec ranges meaningful, and
      // `toPublicListing` empties `units` on a zero count, which drives the
      // "nothing available" state in the picker.
      return toPublicListing(
        { ...property, totalUnitCount: allUnits.length },
        available.length > 0 ? available : allUnits,
        available.length,
      );
    } catch (error) {
      console.error("getPublicListingById error:", error);
      return null;
    }
  },
);

/**
 * One unit, with the property it belongs to — backs the public unit detail
 * page at /properties/[id]/units/[unitId].
 *
 * Resolves through `getPublicListingById`, so a unit that is no longer
 * AVAILABLE is simply not found: the page 404s rather than advertising
 * something nobody can rent.
 */
export async function getPublicUnit(
  propertyId: string,
  unitId: string,
): Promise<{ listing: PublicListing; unit: PublicUnit } | null> {
  const listing = await getPublicListingById(propertyId);
  if (!listing) return null;

  const unit = listing.units.find((candidate) => candidate.id === unitId);
  return unit ? { listing, unit } : null;
}
