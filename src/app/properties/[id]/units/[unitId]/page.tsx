import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Bath, Bed, Car, ChevronLeft, Maximize } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  fontDM,
} from "@/components/landing/fonts";
import {
  fontOutfit,
  landingFontVariables,
} from "@/components/landing/fonts-extra";
import {
  AmenityList,
  BookingCard,
  LocationMap,
  RelatedStrip,
  SpecsBar,
} from "@/components/landing/listing-detail-parts";
import { ListingGallery } from "@/components/landing/ListingGallery";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import {
  demoListings,
  demoToPublicListing,
} from "@/components/landing/listings-data";
import { getPublicUnit } from "@/lib/listings/public-listings";
import {
  bedroomLabel,
  formatPrice,
  formatSqft,
  type PublicListing,
  type PublicUnit,
} from "@/lib/listings/types";
import { requirePublicPage } from "@/lib/public-site/guard";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Public unit detail page — Figma property-detail-page (node 5:4215).
 *
 * The frame's booking card names something different from its page heading,
 * which is exactly the shape of a unit page: the building's photos, location
 * and story up top, and the one unit you can actually sign for in the aside.
 */

type Resolved = { listing: PublicListing; unit: PublicUnit };

async function resolveUnit(
  propertyId: string,
  unitId: string,
): Promise<Resolved | null> {
  // Demo homes stay reachable so a fresh install has something to click into.
  const demo = demoListings.find((entry) => entry.id === propertyId);
  if (demo) {
    const listing = demoToPublicListing(demo);
    const unit = listing.units.find((candidate) => candidate.id === unitId);
    return unit ? { listing, unit } : null;
  }

  return getPublicUnit(propertyId, unitId);
}

/**
 * `unitNumber` is free text an owner typed, so it may already read "Unit 2".
 * Prefixing blindly produced "Unit Unit 2".
 */
function unitHeading(unitNumber: string): string {
  return /^unit\b/i.test(unitNumber) ? unitNumber : `Unit ${unitNumber}`;
}

function availabilityText(unit: PublicUnit): string {
  if (unit.availableNow) return "Available now";
  return `From ${new Date(unit.availableFrom!).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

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
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; unitId: string }>;
}): Promise<Metadata> {
  const { id, unitId } = await params;
  const [{ propertyDetail }, resolved] = await Promise.all([
    getPublicSiteConfig(),
    resolveUnit(id, unitId),
  ]);

  if (!resolved) {
    // The configured title covers a property that cannot be resolved; a URL
    // whose property exists but whose unit does not is a different miss, and
    // saying so is more use to whoever followed the stale link.
    const title = "Unit not found";
    return {
      title,
      description: propertyDetail.seo.description,
      openGraph: {
        title,
        description: propertyDetail.seo.ogDescription,
        type: "website",
        images: [propertyDetail.seo.ogImage],
      },
    };
  }

  const { listing, unit } = resolved;
  const title = `${unitHeading(unit.unitNumber)} — ${listing.name}`;
  const description = `${bedroomLabel(unit.beds)}, ${unit.baths} bath, ${formatSqft(
    unit.sqft,
  )} at ${listing.address}. ${formatPrice(unit.rent)}/month.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      // The unit's own photo when it has one, then the building's, then the
      // configured fallback — each step down is still true of the unit.
      images: [
        unit.images[0] || listing.image || propertyDetail.seo.ogImage,
      ],
    },
  };
}

export default async function UnitDetailPage({
  params,
}: {
  params: Promise<{ id: string; unitId: string }>;
}) {
  // Units live under the property detail page's switch: they are the same
  // listing at a finer grain, and leaving them reachable would keep the whole
  // portfolio browsable through /properties/x/units/y after the toggle.
  await requirePublicPage("propertyDetail");
  const { id, unitId } = await params;
  const resolved = await resolveUnit(id, unitId);
  if (!resolved) notFound();

  const { listing, unit } = resolved;
  const heading = unitHeading(unit.unitNumber);

  // Unit photos first, the building's as backing — a unit rarely has four of
  // its own, and the exterior shots are still true of it. `toPublicUnit`
  // already built exactly that list; re-adding `listing.images` here would
  // only matter for a property with no photos of its own, where that field
  // falls back to whatever the units have — which is how a sibling unit's
  // kitchen used to end up in this unit's gallery.
  const gallery = unit.images.filter(
    (src, index, all) => src && all.indexOf(src) === index,
  );

  const specs = [
    { icon: Bed, label: bedroomLabel(unit.beds) },
    { icon: Bath, label: `${unit.baths} ${unit.baths === 1 ? "bath" : "baths"}` },
    { icon: Maximize, label: formatSqft(unit.sqft) },
    ...(unit.parkingSpaces > 0
      ? [{ icon: Car, label: `${unit.parkingSpaces} parking` }]
      : []),
  ];

  // This unit's own features lead; the building's shared amenities follow.
  const amenities = [...new Set([...unit.features, ...listing.amenities])];

  // Sibling units are the natural next click from here — a visitor comparing
  // 2B against 3A shouldn't have to go back up to the property page.
  const siblings = listing.units.filter((candidate) => candidate.id !== unit.id);

  return (
    <div
      className={cn(
        ...landingFontVariables,
        "min-h-screen w-full bg-mk-canvas text-[#0f172a] dark:text-[#e8ecf3]",
      )}
      style={{ fontFamily: "var(--font-inter)" }}
    >
      <MarketingHeader active="Properties" />

      <div className="mx-auto flex max-w-[1440px] flex-col items-center">
        <div className="flex w-full flex-col gap-[71px] px-6 py-12 md:px-12 lg:px-20">
          {/* Photo gallery */}
          <ListingGallery
            images={gallery}
            alt={`${heading}, ${listing.name}`}
            // The unit's own tour when it has one; `toPublicUnit` has already
            // fallen back to the building's walkthrough otherwise.
            videoUrl={unit.videoUrl}
          />

          {/* Unit details + booking card */}
          <div className="flex flex-col items-start gap-12 py-0 lg:flex-row lg:gap-[69px] lg:py-[42px]">
            <div className="flex min-w-0 flex-1 flex-col gap-6">
              <div className="flex flex-col gap-2">
                {/* Landing straight on a unit shouldn't strand you — this is
                    the only way back up to the building. */}
                <Link
                  href={`/properties/${listing.id}`}
                  className={cn(
                    fontDM,
                    "flex w-fit items-center gap-1 text-[14px] font-semibold text-[#64748b] transition-colors hover:text-[#0f172a] dark:text-[#9aa7bd] dark:hover:text-[#e8ecf3]",
                  )}
                >
                  <ChevronLeft className="size-4" />
                  All units at {listing.name}
                </Link>
                <h1
                  className={cn(
                    fontOutfit,
                    "text-[28px] font-bold text-[#0f172a] dark:text-[#e8ecf3]",
                  )}
                >
                  {heading} · {listing.name}
                </h1>
                <p className={cn(fontDM, "text-[18px] text-[#64748b] dark:text-[#9aa7bd]")}>
                  {listing.address}
                </p>
              </div>

              <SpecsBar specs={specs} petsOk={listing.petsOk} />

              <p className={cn(fontDM, "text-[16px] leading-[1.6] text-[#64748b] dark:text-[#9aa7bd]")}>
                {listing.description}
              </p>

              <AmenityList
                amenities={[
                  ...amenities,
                  listing.petsOk ? "Pet friendly" : "No pets allowed",
                ]}
              />

              <LocationMap
                address={listing.address}
                rentMin={unit.rent}
                className="h-[298px]"
                // The building's position — a unit has no address of its own.
                coordinates={listing.coordinates}
                id={unit.id}
              />
            </div>

            <BookingCard
              title={heading}
              price={formatPrice(unit.rent)}
              terms={[
                { label: "Security deposit", value: formatPrice(unit.deposit) },
                { label: "Move-in", value: availabilityText(unit) },
                {
                  label: "Unit type",
                  value: `${unit.unitType}${
                    typeof unit.floor === "number" ? `, floor ${unit.floor}` : ""
                  }`,
                },
              ]}
              totalLabel="Due at signing"
              totalValue={formatPrice(unit.rent + unit.deposit)}
              // Deliberately not propertyDetail.ctaLabel: that one sits on a
              // card naming the whole property, so it reads "Lease". Here the
              // card names one unit among several and has to say which.
              ctaLabel="Lease this unit"
              // Unused while the card is bookable — the pickers build the
              // checkout href themselves — and this page only renders for a
              // unit that resolved as available.
              ctaHref="/contact"
              offer={{
                propertyId: listing.id,
                unitId: unit.id,
                rent: unit.rent,
                deposit: unit.deposit,
                availableFrom: unit.availableFrom,
                petsOk: listing.petsOk,
              }}
            />
          </div>

          <RelatedStrip
            title={`Other units at ${listing.name}`}
            items={siblings.slice(0, 5).map((sibling) => ({
              href: `/properties/${listing.id}/units/${sibling.id}`,
              name: unitHeading(sibling.unitNumber),
              caption: `${bedroomLabel(sibling.beds)} · ${formatPrice(
                sibling.rent,
              )} /mo`,
              image: sibling.images[0],
            }))}
          />
        </div>

        <MarketingFooter />
      </div>
    </div>
  );
}
