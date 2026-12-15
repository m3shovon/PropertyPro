import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Bath,
  Bed,
  Blocks,
  BookmarkCheck,
  CircleSlash,
  MapPin,
  Maximize,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  bathRange,
  bedRange,
  hasNothingAvailable,
  rentRange,
  sqftRange,
  unavailableCopy,
  type PublicListing,
} from "@/lib/listings/types";
import { fontDM, fontInstrument } from "./fonts";

/**
 * Shared listing cards for the homepage grid and the public listings browser.
 *
 * One card, two modes. A property with a single unit reads like a home — beds,
 * baths, floor area, one rent. A property with several reads like a building —
 * how many units it holds, how many are still open, and the rent span across
 * them — so a twelve-unit block never again looks like a one-bedroom flat.
 *
 * Deliberately *not* a client component: the homepage renders six of these and
 * needs no interactivity from them. The map-pin hover the listings browser
 * wants is supplied by the client wrapper there, not baked in here.
 */

/** The building modes on the stats row, not the availability rollup. */
const hasManyUnits = (listing: PublicListing) => listing.totalUnitCount > 1;

/** "Loft · Studio · Penthouse" — the unit types still on offer. */
function unitTypeLine(listing: PublicListing): string {
  const types = [...new Set(listing.units.map((unit) => unit.unitType))].filter(
    Boolean,
  );
  return types.length > 0 ? types.join("  ·  ") : listing.type;
}

/**
 * Availability sits inline beside the name rather than over the photo — the
 * design keeps the image clean. The dot carries the state so all three
 * variants stay the same shape.
 *
 * A building with nothing to rent is browsable but not rentable, and says why —
 * it would otherwise read as "Soon" and send visitors to a page with no unit to
 * take. Leased, under maintenance and already reserved are three different
 * answers, and the badge gives the one the roll-up actually found.
 */
function AvailabilityBadge({ listing }: { listing: PublicListing }) {
  const { dot, label } = hasNothingAvailable(listing)
    ? { dot: "bg-mk-muted", label: unavailableCopy(listing).short }
    : listing.availableNow
      ? { dot: "bg-[#00b8c4]", label: "Available" }
      : { dot: "bg-amber-500", label: "Soon" };

  return (
    <div
      className={cn(
        fontDM,
        "flex shrink-0 items-center gap-[4.5px] rounded-full border border-mk-line bg-mk-surface px-[9px] py-[4.5px]",
      )}
    >
      <span className={cn("size-[6px] rounded-full", dot)} />
      <span className="text-[10px] font-bold text-mk-ink">{label}</span>
    </div>
  );
}

/** Beds / baths / floor area — the single-unit spec strip. */
function Specs({ listing }: { listing: PublicListing }) {
  const items = [
    { icon: Bed, label: bedRange(listing) },
    { icon: Bath, label: bathRange(listing) },
    { icon: Maximize, label: sqftRange(listing) },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-[33px] gap-y-2 text-[13.17px] tabular-nums text-mk-muted">
      {items.map(({ icon: Icon, label }) => (
        <span key={label} className="flex items-center gap-[4.4px]">
          <Icon className="size-[15.37px] shrink-0" strokeWidth={3.4} />
          {label}
        </span>
      ))}
    </div>
  );
}

/** Total / open / let — the multi-unit inventory strip. */
function UnitStats({ listing }: { listing: PublicListing }) {
  const taken = Math.max(listing.totalUnitCount - listing.availableUnitCount, 0);
  const items = [
    { icon: Blocks, label: `${listing.totalUnitCount} Units` },
    { icon: BookmarkCheck, label: `${listing.availableUnitCount} Available` },
    { icon: CircleSlash, label: `${taken} Taken` },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-[2px] text-[13.5px] font-bold tabular-nums text-mk-body">
      {items.map(({ icon: Icon, label }) => (
        <span key={label} className="flex items-center gap-[7px]">
          <Icon className="size-3 shrink-0 text-mk-muted" strokeWidth={1.5} />
          {label}
        </span>
      ))}
    </div>
  );
}

/**
 * Type line, rule, then rent and the call to action — the block every card
 * closes on.
 */
function CardFooter({ listing }: { listing: PublicListing }) {
  const many = hasManyUnits(listing);
  // "View units" promises a picker with something in it, so a building with
  // none free falls back to the plain property link.
  const cta =
    many && !hasNothingAvailable(listing) ? "View units" : "View property";

  return (
    <div className="flex flex-col gap-[10px] pt-[4px]">
      <p className="truncate text-[12px] capitalize text-mk-faint">
        {many ? unitTypeLine(listing) : listing.type}
      </p>
      <div className="flex flex-col gap-3">
        <div className="h-px w-full bg-mk-line" />
        <div className="flex items-end justify-between gap-3">
          <p
            className={cn(
              fontDM,
              "text-[15px] font-bold tabular-nums text-mk-ink",
            )}
          >
            {rentRange(listing)}
            <span className="font-medium text-mk-muted"> /month</span>
          </p>
          <span className="flex shrink-0 items-center gap-[7px] text-[12px] font-medium text-mk-muted transition-colors group-hover:text-mk-ink">
            {cta}
            <ArrowRight
              className="size-[11px] transition-transform group-hover:translate-x-0.5"
              strokeWidth={2}
            />
          </span>
        </div>
      </div>
    </div>
  );
}

/** Name, availability and address — the head of every card body. */
function CardHeading({ listing }: { listing: PublicListing }) {
  return (
    <div className="flex flex-col gap-[11px]">
      <div className="flex items-center justify-between gap-2">
        <h3
          className={cn(
            fontInstrument,
            "min-w-0 flex-1 truncate text-[16px] font-semibold text-mk-ink",
          )}
        >
          {listing.name}
        </h3>
        <AvailabilityBadge listing={listing} />
      </div>
      <p className="flex items-center gap-1.25 text-[14px] text-mk-muted">
        <MapPin className="size-3.5 shrink-0" strokeWidth={2} />
        <span className="truncate">{listing.address}</span>
      </p>
    </div>
  );
}

/**
 * The whole card is one hit target. The link is stretched over it rather than
 * wrapping it so the heading keeps its own semantics, and the focus ring is
 * drawn on the article via `has-` so keyboard users see the card, not a
 * hairline around an invisible anchor.
 */
const cardShell =
  "group relative flex flex-col bg-mk-surface transition-shadow has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-mk-brand";

/** Vertical card — homepage grid and the browser's Map layout. */
export function ListingCard({
  listing,
  priority = false,
}: {
  listing: PublicListing;
  /** Reserve for a card that is genuinely the LCP element on its page. */
  priority?: boolean;
}) {
  return (
    <article
      className={cn(
        cardShell,
        "h-full overflow-hidden rounded-[15px] shadow-[0px_9px_24px_0px_rgba(0,0,0,0.05)] hover:shadow-[0px_14px_32px_0px_rgba(0,0,0,0.09)] dark:shadow-none",
      )}
    >
      <Link
        href={`/properties/${listing.id}`}
        aria-label={`View ${listing.name}`}
        className="absolute inset-0 z-[1]"
      />
      {/* The design pairs a 209px-tall photo with card widths from 307px
          (homepage grid) to 365px (map pane), so height is what stays fixed. */}
      <div className="relative h-[209px] w-full shrink-0 overflow-hidden bg-mk-surface-2">
        <Image
          src={listing.image}
          alt=""
          fill
          priority={priority}
          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 420px"
          className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        />
      </div>
      <div className="flex flex-1 flex-col gap-4 p-[15px]">
        <CardHeading listing={listing} />
        {hasManyUnits(listing) ? (
          <UnitStats listing={listing} />
        ) : (
          <Specs listing={listing} />
        )}
        <div className="mt-auto">
          <CardFooter listing={listing} />
        </div>
      </div>
    </article>
  );
}

/** Horizontal card — the browser's List layout, alongside the map. */
export function ListingRowCard({ listing }: { listing: PublicListing }) {
  return (
    <article
      className={cn(
        cardShell,
        "w-full gap-5 rounded-[15px] p-4 hover:shadow-[0px_9px_24px_0px_rgba(0,0,0,0.06)] sm:flex-row",
      )}
    >
      <Link
        href={`/properties/${listing.id}`}
        aria-label={`View ${listing.name}`}
        className="absolute inset-0 z-[1] rounded-[15px]"
      />
      <div className="relative h-[207px] w-full shrink-0 overflow-hidden rounded-[12px] bg-mk-surface-2 sm:h-auto sm:min-h-[207px] sm:w-[280px] sm:self-stretch">
        <Image
          src={listing.image}
          alt=""
          fill
          sizes="(max-width: 640px) 100vw, 280px"
          className="object-cover"
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-4">
        <CardHeading listing={listing} />
        <p className="line-clamp-2 text-[13.5px] leading-[22px] text-mk-muted">
          {listing.description}
        </p>
        {hasManyUnits(listing) ? (
          <UnitStats listing={listing} />
        ) : (
          <Specs listing={listing} />
        )}
        <CardFooter listing={listing} />
      </div>
    </article>
  );
}
