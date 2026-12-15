import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Bath, Bed, Car, Maximize } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  fontDM,
} from "@/components/landing/fonts";
import {
  fontOutfit,
  landingFontVariables,
} from "@/components/landing/fonts-extra";
import {
  demoPublicListings,
  demoToPublicListing,
  demoListings,
} from "@/components/landing/listings-data";
import {
  AmenityList,
  BookingCard,
  LocationMap,
  RelatedStrip,
  SpecsBar,
} from "@/components/landing/listing-detail-parts";
import { ListingGallery } from "@/components/landing/ListingGallery";
import { UnitAvailabilityBadges, UnitPicker } from "@/components/landing/UnitPicker";
import {
  getPublicListingById,
  getPublicListings,
} from "@/lib/listings/public-listings";
import {
  bathRange,
  bedRange,
  formatPrice,
  hasNothingAvailable,
  isMultiUnit,
  rentRange,
  sqftRange,
  unavailableCopy,
  type PublicListing,
} from "@/lib/listings/types";
import {
  MarketingFooter,
  MarketingHeader,
} from "@/components/landing/site-chrome";
import { requirePublicPage } from "@/lib/public-site/guard";
import { getPublicSiteConfig } from "@/lib/services/public-site.service";

/**
 * Public listing detail page.
 *
 * Two layouts, chosen by inventory:
 *
 * - **Multi-unit** (Figma 116:2) — the page's job is "choose a unit", so the
 *   gallery collapses to one banner, the property's story takes the left
 *   column, and every available unit gets a card on the right linking through
 *   to its own page. No specs bar or booking aside: those are per-unit.
 * - **Single-unit** (Figma 5:4215) — the classic listing page, since the one
 *   unit *is* the listing.
 */

async function resolveListing(id: string): Promise<PublicListing | null> {
  const demo = demoListings.find((entry) => entry.id === id);
  if (demo) return demoToPublicListing(demo);
  return getPublicListingById(id);
}

async function resolveNearby(currentId: string) {
  const listings = await getPublicListings(6);
  const pool = listings.length > 0 ? listings : demoPublicListings;

  return pool
    .filter((listing) => listing.id !== currentId)
    .slice(0, 5)
    .map((listing) => ({
      href: `/properties/${listing.id}`,
      name: listing.name,
      caption: `${isMultiUnit(listing) ? "From " : ""}${formatPrice(
        listing.rentMin,
      )} /mo`,
      image: listing.image,
    }));
}

/** "From Mar 1, 2027" — the move-in row on the booking card. */
function moveInText(availableNow: boolean, availableFrom: string | null) {
  if (availableNow || !availableFrom) return "Available now";
  return `From ${new Date(availableFrom).toLocaleDateString("en-US", {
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
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const [{ propertyDetail }, listing] = await Promise.all([
    getPublicSiteConfig(),
    resolveListing(id),
  ]);

  // A resolved listing names and describes itself, which beats any fixed copy
  // for search — so the configured SEO is the miss case, not the norm.
  if (!listing) {
    return {
      title: propertyDetail.seo.title,
      description: propertyDetail.seo.description,
      openGraph: {
        title: propertyDetail.seo.ogTitle,
        description: propertyDetail.seo.ogDescription,
        type: "website",
        images: [propertyDetail.seo.ogImage],
      },
    };
  }

  const title = isMultiUnit(listing)
    ? `${listing.name} — ${listing.availableUnitCount} units available`
    : listing.name;

  return {
    title,
    description: listing.description,
    openGraph: {
      title,
      description: listing.description,
      type: "website",
      // The property's own photo is the thing being shared; the configured
      // image only stands in for a listing that has none.
      images: [listing.image || propertyDetail.seo.ogImage],
    },
  };
}

export default async function ListingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const config = await requirePublicPage("propertyDetail");
  const { id } = await params;

  const listing = await resolveListing(id);
  if (!listing) notFound();

  const nearby = await resolveNearby(id);
  // Who is asking no longer changes anything here: the lease button opens the
  // checkout either way, and the checkout resolves the session itself so it can
  // prefill a signed-in applicant's details or collect a new one's.
  const multi = isMultiUnit(listing);
  const soleUnit = listing.units[0];
  // Reachable from the browser now that buildings with nothing free get a card,
  // so the booking column has to stop offering a lease nobody can sign. Why
  // there is nothing to sign — let, under maintenance, or already reserved —
  // comes from the roll-up rather than being assumed.
  const occupied = hasNothingAvailable(listing);

  // Every photo of the building: the property's own shots lead — the first is
  // the one the owner chose as the thumbnail — then each unit's. Units used to
  // be left out entirely whenever the property had a photo of its own, so a
  // building with one exterior shot and three photographed units showed a
  // gallery of one image repeated four times. A unit's `images` already ends
  // with the property's, which is what the dedupe is for.
  const gallery = [
    ...listing.images,
    ...listing.units.flatMap((unit) => unit.images),
  ].filter((src, index, all) => src && all.indexOf(src) === index);

  // Amenities come from the property's own list plus whatever the available
  // units actually offer, rather than a hardcoded stand-in.
  const amenities = [
    ...new Set([
      ...listing.amenities,
      ...listing.units.flatMap((unit) => unit.features),
    ]),
    listing.petsOk ? "Pet friendly" : "No pets allowed",
  ];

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
          {multi ? (
            <div className="flex flex-col gap-10">
              {/* Hero banner (116:22) */}
              <ListingGallery
                variant="hero"
                images={gallery}
                alt={listing.name}
                videoUrl={listing.videoUrl}
                actionsRight={
                  <UnitAvailabilityBadges
                    units={listing.units}
                    totalUnitCount={listing.totalUnitCount}
                  />
                }
              />

              {/* Property story + unit cards (116:348) */}
              <div className="flex flex-col items-start gap-10 lg:flex-row lg:gap-[53px]">
                <div className="flex min-w-0 flex-1 flex-col gap-9 lg:py-[42px]">
                  <div className="flex flex-col gap-2">
                    <h1
                      className={cn(
                        fontOutfit,
                        "text-[28px] font-bold text-[#0f172a] dark:text-[#e8ecf3]",
                      )}
                    >
                      {listing.name}
                    </h1>
                    <p className={cn(fontDM, "text-[18px] text-[#64748b] dark:text-[#9aa7bd]")}>
                      {listing.address}
                    </p>
                  </div>

                  <p
                    className={cn(
                      fontDM,
                      "text-[16px] leading-[1.6] text-[#64748b] dark:text-[#9aa7bd]",
                    )}
                  >
                    {listing.description}
                  </p>

                  {/* Not in the multi-unit frame, but the building's shared
                      amenities are real data the single-unit layout shows —
                      dropping them would lose information, and the left column
                      has the room. */}
                  <AmenityList amenities={amenities} />

                  <LocationMap
                    address={listing.address}
                    rentMin={listing.rentMin}
                    showFrom
                    className="h-[231.88px]"
                    coordinates={listing.coordinates}
                    id={listing.id}
                  />
                </div>

                {/* cards-grid (116:197) — lg:py-[42px] matches the left
                    column's own top padding so "Available units" lines up
                    with the property title instead of sitting above it. */}
                <UnitPicker
                  propertyId={listing.id}
                  units={listing.units}
                  totalUnitCount={listing.totalUnitCount}
                  heading={config.propertyDetail.unitsHeading}
                  className="lg:py-[42px]"
                />
              </div>
            </div>
          ) : (
            <>
              {/* Photo gallery (5:4235) */}
              <ListingGallery
                images={gallery}
                alt={listing.name}
                videoUrl={listing.videoUrl}
              />

              {/* Details + booking card (5:4252) */}
              <div className="flex flex-col items-start gap-12 py-0 lg:flex-row lg:gap-[69px] lg:py-[42px]">
                <div className="flex min-w-0 flex-1 flex-col gap-6">
                  <div className="flex flex-col gap-2">
                    <h1
                      className={cn(
                        fontOutfit,
                        "text-[28px] font-bold text-[#0f172a] dark:text-[#e8ecf3]",
                      )}
                    >
                      {listing.name}
                    </h1>
                    <p className={cn(fontDM, "text-[18px] text-[#64748b] dark:text-[#9aa7bd]")}>
                      {listing.address}
                    </p>
                  </div>

                  <SpecsBar
                    specs={[
                      { icon: Bed, label: bedRange(listing) },
                      { icon: Bath, label: bathRange(listing) },
                      { icon: Maximize, label: sqftRange(listing) },
                      ...(soleUnit && soleUnit.parkingSpaces > 0
                        ? [
                            {
                              icon: Car,
                              label: `${soleUnit.parkingSpaces} parking`,
                            },
                          ]
                        : []),
                    ]}
                    petsOk={listing.petsOk}
                  />

                  <p
                    className={cn(
                      fontDM,
                      "text-[16px] leading-[1.6] text-[#64748b] dark:text-[#9aa7bd]",
                    )}
                  >
                    {listing.description}
                  </p>

                  <AmenityList amenities={amenities} />

                  {/* Nothing available means the picker only renders its
                      "all units leased" state, for a bookmarked URL. */}
                  {listing.units.length === 0 && (
                    <UnitPicker
                      propertyId={listing.id}
                      units={listing.units}
                      totalUnitCount={listing.totalUnitCount}
                      heading={config.propertyDetail.unitsHeading}
                    />
                  )}

                  <LocationMap
                    address={listing.address}
                    rentMin={listing.rentMin}
                    className="h-[298px]"
                    coordinates={listing.coordinates}
                    id={listing.id}
                  />
                </div>

                <BookingCard
                  title={listing.name}
                  // A let building has no single asking price, so it quotes the
                  // span its units actually go for.
                  price={
                    occupied ? rentRange(listing) : formatPrice(listing.rentMin)
                  }
                  terms={
                    soleUnit
                      ? [
                          {
                            label: "Security deposit",
                            value: formatPrice(soleUnit.deposit),
                          },
                          {
                            label: "Move-in",
                            value: moveInText(
                              soleUnit.availableNow,
                              soleUnit.availableFrom,
                            ),
                          },
                        ]
                      : []
                  }
                  totalLabel="Due at signing"
                  totalValue={formatPrice(
                    listing.rentMin + (soleUnit?.deposit ?? 0),
                  )}
                  // Only the lease action is configurable: the occupied state
                  // is an enquiry, and pointing an admin's "Lease" wording at
                  // a lease nobody can sign is the bug the state exists to fix.
                  ctaLabel={
                    occupied
                      ? "Ask about availability"
                      : config.propertyDetail.ctaLabel
                  }
                  // Only ever followed in the enquiry state — a bookable card
                  // builds its own checkout href from the pickers.
                  ctaHref="/contact"
                  // No unitId: this card names the property, and the property
                  // checkout resolves the one unit it has.
                  offer={
                    soleUnit && !occupied
                      ? {
                          propertyId: listing.id,
                          rent: soleUnit.rent,
                          deposit: soleUnit.deposit,
                          availableFrom: soleUnit.availableFrom,
                          petsOk: listing.petsOk,
                        }
                      : undefined
                  }
                  unavailable={occupied}
                  note={occupied ? unavailableCopy(listing).note : undefined}
                />
              </div>
            </>
          )}

          <RelatedStrip
            title={config.propertyDetail.nearbyHeading}
            items={nearby}
          />
        </div>

        <MarketingFooter />
      </div>
    </div>
  );
}
