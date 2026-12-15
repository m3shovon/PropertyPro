import type { PublicListing } from "@/lib/listings/types";
import { buildUnitMix } from "@/lib/listings/types";

export interface DemoListing {
  id: string;
  name: string;
  address: string;
  /** Monthly rent in dollars. */
  price: number;
  beds: number;
  baths: number;
  sqft: number;
  image: string;
  description: string;
  petsOk: boolean;
  availableNow: boolean;
  /** ISO date the home was listed — drives the "Newest" sort. */
  listedAt: string;
  /** Price-pin position on the demo map, as percentages of the pane. */
  pin: { left: number; top: number };
}

export { formatPrice, formatSqft } from "@/lib/listings/types";

/**
 * Demo portfolio shared by the landing page (first six) and the public
 * listings browser. Twelve owner-managed homes, matching the marketing copy.
 */
export const demoListings: DemoListing[] = [
  {
    id: "silverwood-manor",
    name: "Silverwood Manor",
    address: "6391 Elgin St. Celina, Delaware 10299",
    price: 1850,
    beds: 4,
    baths: 3,
    sqft: 1800,
    image: "/landing/listing-1.jpg",
    description:
      "A stately family home framed by mature silver birches. Formal living and dining rooms, a chef's kitchen with island seating, and a wraparound porch made for slow evenings.",
    petsOk: true,
    availableNow: true,
    listedAt: "2026-07-16",
    pin: { left: 10.9, top: 22.7 },
  },
  {
    id: "palmstone-residences",
    name: "Palmstone Residences",
    address: "1901 Thornridge Cir. Shiloh, Hawaii 81063",
    price: 2400,
    beds: 4,
    baths: 2,
    sqft: 1500,
    image: "/landing/listing-2.jpg",
    description:
      "Resort-style living with palm-lined walkways and a shared saltwater pool. Open-plan interiors, a lanai off the primary suite, and covered parking for two.",
    petsOk: false,
    availableNow: true,
    listedAt: "2026-07-15",
    pin: { left: 32.8, top: 13 },
  },
  {
    id: "cedar-grove-estate",
    name: "Cedar Grove Estate",
    address: "1901 Thornridge Cir. Shiloh, Hawaii 81063",
    price: 2100,
    beds: 5,
    baths: 4,
    sqft: 2200,
    image: "/landing/listing-3.jpg",
    description:
      "Sprawling five-bedroom estate tucked behind a cedar hedge. Vaulted great room with a stone fireplace, a study, and a fenced backyard with mature fruit trees.",
    petsOk: true,
    availableNow: false,
    listedAt: "2026-07-12",
    pin: { left: 51.7, top: 28.1 },
  },
  {
    id: "harborview-loft",
    name: "Harborview Loft",
    address: "224 Marina Blvd, San Francisco, CA 94105",
    price: 2650,
    beds: 2,
    baths: 2,
    sqft: 1050,
    image: "/landing/listing-4.jpg",
    description:
      "Industrial-chic loft overlooking the marina. Exposed ductwork, polished concrete floors, and wall-to-wall windows that fill the space with harbor light.",
    petsOk: false,
    availableNow: true,
    listedAt: "2026-07-17",
    pin: { left: 18.9, top: 36.7 },
  },
  {
    id: "maple-ridge-estate",
    name: "Maple Ridge Estate",
    address: "4812 Willow Creek Dr, Austin, TX 78745",
    price: 3200,
    beds: 4,
    baths: 3,
    sqft: 2400,
    image: "/landing/listing-5.jpg",
    description:
      "Modern farmhouse on a quiet ridge with hill-country views. Designer kitchen with double ovens, a media room, and a shaded patio with an outdoor kitchen.",
    petsOk: true,
    availableNow: true,
    listedAt: "2026-07-08",
    pin: { left: 59.6, top: 43.2 },
  },
  {
    id: "elmwood-bungalow",
    name: "Elmwood Bungalow",
    address: "738 Oak Hill Rd, Portland, OR 97201",
    price: 2150,
    beds: 3,
    baths: 2,
    sqft: 1650,
    image: "/landing/listing-6.jpg",
    description:
      "Classic craftsman bungalow with original millwork and a modern kitchen. Sunroom office, detached studio over the garage, and a landscaped garden plot.",
    petsOk: true,
    availableNow: false,
    listedAt: "2026-07-05",
    pin: { left: 8, top: 49.7 },
  },
  {
    id: "eastside-retreat",
    name: "Eastside Retreat",
    address: "724 Bellevue Way NE, Seattle",
    price: 2200,
    beds: 2,
    baths: 1,
    sqft: 850,
    image: "/landing/listing-7.jpg",
    description:
      "Bright contemporary apartment with floor-to-ceiling windows and stunning Lake Washington views. Crisp modern kitchen with quartz counters, in-unit laundry, and secure underground parking. Minutes from the waterfront and downtown Bellevue.",
    petsOk: false,
    availableNow: true,
    listedAt: "2026-07-23",
    pin: { left: 41.7, top: 54 },
  },
  {
    id: "maple-grove-cottage",
    name: "Maple Grove Cottage",
    address: "47 Birchwood Ln, Portland",
    price: 1650,
    beds: 2,
    baths: 1,
    sqft: 980,
    image: "/landing/listing-8.jpg",
    description:
      "A cozy craftsman cottage beneath mature maple trees. Sunlit interiors with hardwood floors, built-in bookshelves, and a renovated kitchen. Private backyard garden perfect for weekend mornings.",
    petsOk: true,
    availableNow: true,
    listedAt: "2026-07-22",
    pin: { left: 25.8, top: 67 },
  },
  {
    id: "skyline-terrace",
    name: "Skyline Terrace",
    address: "880 Meridian Ave, Denver",
    price: 3100,
    beds: 3,
    baths: 2,
    sqft: 1450,
    image: "/landing/listing-9.jpg",
    description:
      "Elegant penthouse with sweeping Rocky Mountain views from two private terraces. Open-plan living, designer finishes, and a gourmet kitchen. Includes two parking spaces and rooftop pool.",
    petsOk: false,
    availableNow: true,
    listedAt: "2026-07-21",
    pin: { left: 59.6, top: 75.6 },
  },
  {
    id: "the-elmwood",
    name: "The Elmwood",
    address: "1203 Oak Creek Blvd, Nashville",
    price: 2050,
    beds: 2,
    baths: 2,
    sqft: 1120,
    image: "/landing/listing-10.jpg",
    description:
      "Stylish apartment with exposed brick walls and 10-foot ceilings. Quartz countertops, updated baths, and a private balcony with garden views. Walkable to top dining and entertainment.",
    petsOk: true,
    availableNow: true,
    listedAt: "2026-07-20",
    pin: { left: 11.9, top: 84.2 },
  },
  {
    id: "pebble-cove-bungalow",
    name: "Pebble Cove Bungalow",
    address: "58 Shoreline Dr, Malibu",
    price: 4200,
    beds: 3,
    baths: 2,
    sqft: 1280,
    image: "/landing/listing-11.jpg",
    description:
      "Sun-drenched coastal bungalow two blocks from the beach. Vaulted ceilings, white oak floors, open living flowing to a breezy deck. Renovated kitchen and spa-inspired primary bath.",
    petsOk: false,
    availableNow: true,
    listedAt: "2026-07-19",
    pin: { left: 47.7, top: 91.8 },
  },
  {
    id: "riverbend-studio",
    name: "Riverbend Studio",
    address: "310 Riverwalk Rd, Portland, OR 97204",
    price: 1400,
    beds: 1,
    baths: 1,
    sqft: 520,
    image: "/landing/hero.jpg",
    description:
      "Efficient studio above the riverwalk with a Juliet balcony and morning light. Murphy bed, full kitchen with breakfast bar, and bike storage. Steps from cafés and the streetcar line.",
    petsOk: true,
    availableNow: true,
    listedAt: "2026-07-18",
    pin: { left: 73.6, top: 19.4 },
  },
];

/**
 * Presents a demo home in the same shape as a database listing — a
 * single-unit property — so the cards, the browser and the detail page have
 * exactly one type to render. Used only as the fallback when the Property
 * collection has nothing publicly listable yet.
 */
export function demoToPublicListing(demo: DemoListing): PublicListing {
  const unit = {
    id: `${demo.id}-unit`,
    unitNumber: "1",
    unitType: "unit",
    beds: demo.beds,
    baths: demo.baths,
    sqft: demo.sqft,
    rent: demo.price,
    deposit: demo.price,
    availableFrom: null,
    availableNow: demo.availableNow,
    parkingSpaces: 1,
    images: [demo.image],
    features: ["In-unit laundry", "Dishwasher", "Central A/C"],
  };

  return {
    id: demo.id,
    name: demo.name,
    address: demo.address,
    type: "house",
    description: demo.description,
    image: demo.image,
    images: [demo.image],
    amenities: ["In-unit laundry", "Dishwasher", "Central A/C", "Hardwood floors"],
    petsOk: demo.petsOk,
    listedAt: demo.listedAt,

    availableUnitCount: 1,
    totalUnitCount: 1,
    rentMin: demo.price,
    rentMax: demo.price,
    bedsMin: demo.beds,
    bedsMax: demo.beds,
    bathsMin: demo.baths,
    bathsMax: demo.baths,
    sqftMin: demo.sqft,
    sqftMax: demo.sqft,
    availableNow: demo.availableNow,
    unitMix: buildUnitMix([unit]),
    // Every demo home is rentable — the portfolio only ever stands in for an
    // empty collection, and a placeholder that reads "Fully occupied" would
    // describe a database state that does not exist.
    status: "available",

    units: [unit],
    pin: demo.pin,
  };
}

/** The six homes featured on the landing page grid. */
export const featuredListings = demoListings.slice(0, 6);

/** Demo portfolio in listing shape — the fallback for both public pages. */
export const demoPublicListings: PublicListing[] =
  demoListings.map(demoToPublicListing);
