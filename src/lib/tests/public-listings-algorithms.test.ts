/**
 * Public listings algorithms.
 *
 * The read path behind the marketing site had no tests at all, which is how the
 * two halves of its unit predicate (query syntax for $elemMatch, aggregation
 * expressions for $filter) came to be a pair nothing was checking. The parity
 * test below is the point of this file; the rest pins the display and URL rules
 * the hero, the filter bar and the cards all read through.
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  unitConditions,
  unitQuery,
} from "@/lib/listings/public-listings";
import {
  availabilityLabel,
  availableBedOptions,
  buildUnitMix,
  hasActiveListingFilters,
  hasNothingAvailable,
  listingFiltersToQuery,
  parseListingFilters,
  priceLadder,
  unavailableCopy,
  type ListingFilters,
  type ListingStatus,
  type PublicListing,
  type PublicUnit,
} from "@/lib/listings/types";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const filtersWith = (overrides: Partial<ListingFilters>): ListingFilters => ({
  location: null,
  maxRent: null,
  homeType: null,
  beds: null,
  petsOnly: false,
  availableOnly: false,
  ids: null,
  sort: "newest",
  page: 1,
  ...overrides,
});

const unit = (beds: number, rent: number): Record<string, number> => ({
  bedrooms: beds,
  rentAmount: rent,
});

const SAMPLE_UNITS = [
  unit(0, 900),
  unit(1, 1400),
  unit(2, 2000),
  unit(3, 3200),
  unit(5, 6000),
];

const listing = (overrides: Partial<PublicListing>): PublicListing =>
  ({
    id: "p1",
    name: "Test",
    address: "1 Test St",
    type: "apartment",
    description: "",
    image: "",
    images: [],
    amenities: [],
    petsOk: false,
    listedAt: "2026-01-01T00:00:00.000Z",
    availableUnitCount: 1,
    totalUnitCount: 1,
    rentMin: 1000,
    rentMax: 1000,
    bedsMin: 1,
    bedsMax: 1,
    bathsMin: 1,
    bathsMax: 1,
    sqftMin: 500,
    sqftMax: 500,
    availableNow: true,
    unitMix: [],
    status: "available",
    units: [],
    pin: { left: 0, top: 0 },
    ...overrides,
  }) as PublicListing;

// ---------------------------------------------------------------------------
// Minimal evaluators for the two dialects the builders emit. Deliberately
// strict: an operator neither builder used before throws rather than being
// waved through, so a new filter shape cannot pass this test unexamined.
// ---------------------------------------------------------------------------

function matchesQuery(
  candidate: Record<string, number>,
  query: Record<string, unknown>,
): boolean {
  return Object.entries(query).every(([field, condition]) => {
    const value = candidate[field];
    if (condition && typeof condition === "object") {
      return Object.entries(condition as Record<string, number>).every(
        ([operator, operand]) => {
          if (operator === "$gte") return value >= operand;
          if (operator === "$lte") return value <= operand;
          throw new Error(`Unsupported query operator: ${operator}`);
        },
      );
    }
    return value === condition;
  });
}

function matchesExpression(
  candidate: Record<string, number>,
  conditions: Record<string, unknown>[],
): boolean {
  return conditions.every((condition) => {
    const [operator, operands] = Object.entries(condition)[0] as [
      string,
      [string, number],
    ];
    const value = candidate[operands[0].replace("$$unit.", "")];
    const operand = operands[1];
    if (operator === "$eq") return value === operand;
    if (operator === "$gte") return value >= operand;
    if (operator === "$lte") return value <= operand;
    throw new Error(`Unsupported aggregation operator: ${operator}`);
  });
}

// ---------------------------------------------------------------------------
// The invariant: one predicate, two dialects
// ---------------------------------------------------------------------------

test("unit filters agree across query syntax and aggregation syntax", () => {
  const combinations: Partial<ListingFilters>[] = [
    {},
    { beds: 0 },
    { beds: 1 },
    { beds: 2 },
    { beds: 3 },
    { maxRent: 1500 },
    { maxRent: 900 },
    { beds: 2, maxRent: 2500 },
    { beds: 3, maxRent: 3200 },
    { beds: 0, maxRent: 500 },
  ];

  for (const overrides of combinations) {
    const filters = filtersWith(overrides);
    const query = unitQuery(filters);
    const conditions = unitConditions(filters);

    assert.equal(
      Object.keys(query).length,
      conditions.length,
      `filter count drifted for ${JSON.stringify(overrides)}`,
    );

    for (const candidate of SAMPLE_UNITS) {
      assert.equal(
        matchesQuery(candidate, query),
        matchesExpression(candidate, conditions),
        `dialects disagree on ${JSON.stringify(candidate)} for ${JSON.stringify(
          overrides,
        )}`,
      );
    }
  }
});

test("bedroom filter 3 means three or more, every other value is exact", () => {
  const threePlus = filtersWith({ beds: 3 });
  const exactlyTwo = filtersWith({ beds: 2 });

  assert.equal(matchesQuery(unit(5, 1000), unitQuery(threePlus)), true);
  assert.equal(
    matchesExpression(unit(5, 1000), unitConditions(threePlus)),
    true,
  );
  assert.equal(matchesQuery(unit(3, 1000), unitQuery(exactlyTwo)), false);
  assert.equal(
    matchesExpression(unit(3, 1000), unitConditions(exactlyTwo)),
    false,
  );
});

test("studio is a filter, not an absent one", () => {
  const studios = filtersWith({ beds: 0 });

  assert.deepEqual(unitQuery(studios), { bedrooms: 0 });
  assert.equal(unitConditions(studios).length, 1);
  assert.equal(matchesQuery(unit(0, 900), unitQuery(studios)), true);
  assert.equal(matchesQuery(unit(1, 900), unitQuery(studios)), false);
});

// ---------------------------------------------------------------------------
// Availability copy — the states that used to collapse into "Fully occupied"
// ---------------------------------------------------------------------------

test("a building with nothing free says why, per rollup status", () => {
  const cases: Record<ListingStatus, string> = {
    occupied: "Fully occupied",
    maintenance: "Under maintenance",
    unavailable: "Not available",
    available: "Reserved",
  };

  for (const [status, expected] of Object.entries(cases)) {
    const candidate = listing({
      availableUnitCount: 0,
      status: status as ListingStatus,
    });
    assert.equal(hasNothingAvailable(candidate), true);
    assert.equal(availabilityLabel(candidate), expected);
    assert.equal(unavailableCopy(candidate).long, expected);
    assert.ok(unavailableCopy(candidate).short.length > 0);
    assert.ok(unavailableCopy(candidate).note.length > 0);
  }
});

test("available inventory reports the count, not the status", () => {
  assert.equal(
    availabilityLabel(listing({ availableUnitCount: 4 })),
    "4 units available",
  );
  assert.equal(availabilityLabel(listing({ availableUnitCount: 1 })), "Available");
  assert.equal(
    availabilityLabel(listing({ availableUnitCount: 1, availableNow: false })),
    "Available soon",
  );
});

// ---------------------------------------------------------------------------
// URL <-> filters
// ---------------------------------------------------------------------------

test("empty form fields read as no filter, not as zero", () => {
  const { filters, savedOnly } = parseListingFilters({
    location: "",
    maxRent: "",
    beds: "",
    type: "",
  });

  assert.equal(filters.beds, null);
  assert.equal(filters.maxRent, null);
  assert.equal(filters.location, null);
  assert.equal(filters.homeType, null);
  assert.equal(savedOnly, false);
  assert.equal(hasActiveListingFilters(filters, savedOnly), false);
});

test("filters survive a round trip through the query string", () => {
  const original = filtersWith({
    location: "Portland, OR",
    maxRent: 2200,
    homeType: "apartment",
    beds: 0,
    petsOnly: true,
    availableOnly: true,
    sort: "price-asc",
    page: 3,
  });

  const { filters, savedOnly } = parseListingFilters(
    Object.fromEntries(
      new URLSearchParams(listingFiltersToQuery(original, false)),
    ),
  );

  assert.equal(savedOnly, false);
  assert.deepEqual({ ...filters, ids: null }, { ...original, ids: null });
});

test("saved-homes filtering distinguishes empty from off", () => {
  const off = parseListingFilters({});
  assert.equal(off.savedOnly, false);
  assert.equal(off.filters.ids, null);

  const emptySaved = parseListingFilters({ saved: "none" });
  assert.equal(emptySaved.savedOnly, true);
  assert.deepEqual(emptySaved.filters.ids, []);

  const withIds = parseListingFilters({ saved: "a,b" });
  assert.deepEqual(withIds.filters.ids, ["a", "b"]);
});

test("hand-edited filter values are refused rather than passed to the database", () => {
  const { filters } = parseListingFilters({
    beds: "9",
    maxRent: "-100",
    type: "'; drop",
    page: "0",
  });

  assert.equal(filters.beds, null);
  assert.equal(filters.maxRent, null);
  assert.equal(filters.homeType, null);
  assert.equal(filters.page, 1);
});

// ---------------------------------------------------------------------------
// Controls derived from the portfolio
// ---------------------------------------------------------------------------

test("every price option can return something and the top one hides nothing", () => {
  for (const [min, max] of [
    [900, 6000],
    [1800, 1800],
    [500, 25000],
    [2400, 3000],
  ]) {
    const ladder = priceLadder(min, max);
    assert.ok(ladder.length > 0, `no options for ${min}-${max}`);
    assert.ok(
      ladder[0] >= Math.min(min, max),
      `cheapest option ${ladder[0]} is below the cheapest unit`,
    );
    assert.ok(
      ladder.at(-1)! >= max,
      `top option ${ladder.at(-1)} hides the priciest unit at ${max}`,
    );
    assert.deepEqual(ladder, [...ladder].sort((a, b) => a - b));
    assert.equal(new Set(ladder).size, ladder.length);
  }

  assert.deepEqual(priceLadder(0, 0), []);
});

test("bedroom chips only offer what the portfolio holds", () => {
  const options = availableBedOptions([0, 1]).map((option) => option.value);
  assert.deepEqual(options, [null, 0, 1]);

  const withLarge = availableBedOptions([2, 4]).map((option) => option.value);
  assert.deepEqual(withLarge, [null, 2, 3]);

  // No facets resolved: offer everything rather than nothing.
  assert.equal(availableBedOptions([]).length, 5);
});

test("unit mix groups by bedroom count, studios first", () => {
  const units = [
    { beds: 1 },
    { beds: 0 },
    { beds: 1 },
    { beds: 2 },
  ] as PublicUnit[];

  assert.deepEqual(buildUnitMix(units), [
    { label: "Studio", count: 1 },
    { label: "1 bd", count: 2 },
    { label: "2 bd", count: 1 },
  ]);
});
