import type { ComponentType } from "react";
import Image from "next/image";
import Link from "next/link";
import { PawPrint } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/listings/types";
import { BookingControls } from "./BookingControls";
import { PropertyMap } from "./PropertyMap";
import { fontDM } from "./fonts";
import { fontOutfit } from "./fonts-extra";

/**
 * Building blocks shared by the two public detail pages — the property page
 * (/properties/[id]) and the unit page (/properties/[id]/units/[unitId]).
 *
 * Both render the same Figma frame (property-detail-page, node 5:4215); what
 * differs is only *what* they describe. Keeping the pieces here is what stops
 * the two pages drifting apart.
 */

// The photo grid, the photo/video buttons and the overlays they open live in
// `ListingGallery` — they share one piece of state (which photo is open), so
// they are one client component rather than three server-rendered pieces.

/** Spec strip: beds / baths / sqft / parking / pets (5:4257). */
export function SpecsBar({
  specs,
  petsOk,
}: {
  specs: { icon: ComponentType<{ className?: string; strokeWidth?: number }>; label: string }[];
  petsOk: boolean;
}) {
  return (
    <div
      className={cn(
        fontDM,
        "flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[16px] bg-white p-5 text-[14px] tabular-nums text-[#0f172a] shadow-[0px_9px_24px_0px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:text-[#e8ecf3] dark:shadow-none",
      )}
    >
      {specs.map(({ icon: Icon, label }) => (
        <span key={label} className="flex items-center gap-2">
          <Icon className="size-5 text-[#334155] dark:text-[#9aa7bd]" strokeWidth={1.75} />
          {label}
        </span>
      ))}
      <span className="flex items-center gap-2 font-semibold">
        <PawPrint className="size-5 text-[#334155] dark:text-[#9aa7bd]" strokeWidth={1.75} />
        {petsOk ? "Pets OK" : "No pets"}
      </span>
    </div>
  );
}

/** Two-column amenity checklist (5:4279). */
export function AmenityList({ amenities }: { amenities: string[] }) {
  if (amenities.length === 0) return null;

  const columns = [
    amenities.filter((_, i) => i % 2 === 0),
    amenities.filter((_, i) => i % 2 === 1),
  ];

  return (
    <div className="flex flex-col gap-6 py-[26px]">
      <h2 className={cn(fontOutfit, "text-[15px] font-bold text-[#0f172a] dark:text-[#e8ecf3]")}>
        Amenities
      </h2>
      <div className="flex max-w-[825px] flex-col gap-3 sm:flex-row sm:gap-12">
        {columns.map((column, columnIndex) => (
          <div key={columnIndex} className="flex flex-1 flex-col gap-3">
            {column.map((amenity) => (
              <div key={amenity} className="flex items-center gap-3">
                <span className="size-4 shrink-0 rounded-[4px] border border-[#e2e8f0] bg-white dark:border-[#2d374b] dark:bg-[#1a2333]" />
                <span className={cn(fontDM, "text-[14px] text-[#0f172a] dark:text-[#c9d3e2]")}>
                  {amenity}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Neighbourhood map with a rent pin (5:4302).
 *
 * Real Google map when the property has been geocoded and the install has a
 * Maps key; otherwise the original static image, so a portfolio that is only
 * partly geocoded — and an install with no key at all — still renders the
 * frame rather than a hole in the page.
 */
export function LocationMap({
  address,
  rentMin,
  showFrom = false,
  className,
  coordinates,
  id,
}: {
  address: string;
  rentMin: number;
  showFrom?: boolean;
  className?: string;
  coordinates?: { lat: number; lng: number };
  /** Marker key — the property or unit the pin represents. */
  id?: string;
}) {
  const wrapper = cn(
    "relative w-full overflow-hidden rounded-[24px] shadow-sm dark:shadow-none",
    className,
  );

  const staticMap = (
    <div className={wrapper}>
      <Image
        src="/landing/map.jpg"
        alt={`Map around ${address}`}
        fill
        sizes="(max-width: 1024px) 100vw, 825px"
        className="object-cover"
      />
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#101828] px-[13px] py-[7px] text-[12.5px] font-bold tabular-nums text-white shadow-lg">
        {formatPrice(rentMin)}
        {showFrom && "+"}
      </div>
    </div>
  );

  // Never geocoded — there is no position to show whatever the provider is.
  if (!coordinates) return staticMap;

  return (
    <PropertyMap
      className={wrapper}
      pins={[
        {
          id: id ?? address,
          coordinates,
          price: rentMin,
          showFrom,
          label: address,
        },
      ]}
      fallback={staticMap}
    />
  );
}

/**
 * What the booking card needs to quote a real lease. Present on a card that can
 * actually be booked; absent on one describing a fully occupied building, where
 * the card degrades to an enquiry.
 */
export interface BookingOffer {
  propertyId: string;
  /**
   * Omitted on a single-unit property page, whose card names the property. The
   * property-level checkout resolves the sole available unit.
   */
  unitId?: string;
  rent: number;
  deposit: number;
  /** ISO date the unit frees up, or null when it is ready now. */
  availableFrom: string | null;
  petsOk: boolean;
}

/**
 * Sticky booking aside (5:4303). The heading names the thing being leased —
 * the property on a single-unit page, the unit on a unit page — which is why
 * it is a prop rather than always the property name.
 *
 * With an `offer` the pickers are live and the CTA opens the checkout carrying
 * whatever was chosen. Without one — a fully occupied building — the card keeps
 * its static shape and the caller supplies an enquiry CTA instead.
 */
export function BookingCard({
  title,
  price,
  priceSuffix = "/per month",
  terms,
  totalLabel,
  totalValue,
  ctaLabel,
  ctaHref,
  offer,
  unavailable = false,
  note = "You won't be charged yet",
}: {
  title: string;
  price: string;
  priceSuffix?: string;
  terms: { label: string; value: string }[];
  totalLabel: string;
  totalValue: string;
  ctaLabel: string;
  ctaHref: string;
  /** Makes the pickers real. See `BookingOffer`. */
  offer?: BookingOffer;
  /**
   * Nothing here can be leased. The move-in, term and occupant pickers and the
   * signing total all describe a booking that cannot happen, so they come out
   * and the caller supplies an enquiry CTA in place of the lease one.
   */
  unavailable?: boolean;
  /** Small print under the CTA. */
  note?: string;
}) {
  const bookable = Boolean(offer) && !unavailable;

  return (
    <aside
      className={cn(
        fontDM,
        "flex w-full shrink-0 flex-col gap-8 self-start rounded-[24px] bg-white p-8 drop-shadow-[0px_12px_20px_rgba(0,0,0,0.05)] dark:bg-[#111826] dark:drop-shadow-none lg:sticky lg:top-[calc(var(--mk-header-h)+16px)] lg:w-[400px]",
      )}
    >
      <div className="flex flex-col gap-2">
        <p className={cn(fontOutfit, "text-[24px] font-bold text-[#0f172a] dark:text-[#e8ecf3]")}>
          {title}
        </p>
        <p className="flex flex-wrap items-baseline gap-1">
          <span
            className={cn(
              fontOutfit,
              "text-[24px] font-bold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]",
            )}
          >
            {price}
          </span>
          <span className="text-[14px] text-[#64748b] dark:text-[#9aa7bd]">{priceSuffix}</span>
        </p>
      </div>

      {bookable ? (
        // The pickers, the itemised terms and the CTA all move together: each
        // one reflects the choices, so they belong to one client island rather
        // than three that would have to keep each other in step.
        <BookingControls
          propertyId={offer!.propertyId}
          unitId={offer!.unitId}
          rent={offer!.rent}
          deposit={offer!.deposit}
          availableFrom={offer!.availableFrom}
          petsOk={offer!.petsOk}
          ctaLabel={ctaLabel}
          totalLabel={totalLabel}
        />
      ) : (
        <>
          {terms.length > 0 && (
            <div className="flex flex-col gap-4 text-[14px]">
              <p className="font-bold uppercase text-[#0f172a] dark:text-[#e8ecf3]">
                Lease Terms
              </p>
              <div className="flex flex-col gap-3">
                {terms.map((term) => (
                  <div
                    key={term.label}
                    className="flex items-start justify-between gap-4"
                  >
                    <span className="text-[#64748b] dark:text-[#9aa7bd]">
                      {term.label}
                    </span>
                    <span className="text-right font-semibold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]">
                      {term.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-5">
            {!unavailable && (
              <div className="flex items-baseline justify-between border-t border-[#e2e8f0] pt-5 dark:border-[#232c3d]">
                <span className="text-[16px] font-semibold text-[#0f172a] dark:text-[#e8ecf3]">
                  {totalLabel}
                </span>
                <span
                  className={cn(
                    fontOutfit,
                    "text-[20px] font-bold tabular-nums text-[#0f172a] dark:text-[#e8ecf3]",
                  )}
                >
                  {totalValue}
                </span>
              </div>
            )}
            <Link
              href={ctaHref}
              className="flex items-center justify-center rounded-[8px] bg-[#1e293b] px-6 py-3.5 text-[15px] font-semibold text-white transition-colors hover:bg-[#0f172a] dark:bg-white dark:text-[#0b0f17] dark:hover:bg-[#dbe2ee]"
            >
              {ctaLabel}
            </Link>
            <p className="text-center text-[12px] text-[#64748b] dark:text-[#9aa7bd]">
              {note}
            </p>
          </div>
        </>
      )}
    </aside>
  );
}

/** Horizontal card strip used by both pages' bottom section (5:4345). */
export function RelatedStrip({
  title,
  items,
}: {
  title: string;
  items: { href: string; name: string; caption: string; image: string }[];
}) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-6 border-t border-[#e2e8f0] pt-10 dark:border-[#232c3d]">
      <h2 className={cn(fontOutfit, "text-[22px] font-bold text-[#0f172a] dark:text-[#e8ecf3]")}>
        {title}
      </h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 lg:gap-[16px]">
        {items.map((item) => (
          <Link key={item.href} href={item.href} className="group flex flex-col gap-3">
            <div className="relative h-[140px] w-full overflow-hidden rounded-[12px]">
              <Image
                src={item.image}
                alt={item.name}
                fill
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 246px"
                className="object-cover transition-transform duration-300 group-hover:scale-105"
              />
            </div>
            <div className="flex flex-col gap-1">
              <p
                className={cn(
                  fontOutfit,
                  "truncate text-[16px] font-semibold text-[#0f172a] dark:text-[#e8ecf3]",
                )}
              >
                {item.name}
              </p>
              <p className={cn(fontDM, "text-[14px] tabular-nums text-[#64748b] dark:text-[#9aa7bd]")}>
                {item.caption}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
