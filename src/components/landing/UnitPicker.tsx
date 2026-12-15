import Image from "next/image";
import Link from "next/link";
import { Bath, Bed, Maximize } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatPrice, formatSqft, type PublicUnit } from "@/lib/listings/types";
import { fontDM, fontInstrument } from "./fonts";
import { fontOutfit } from "./fonts-extra";

/**
 * The "Available units" column on a multi-unit listing detail page
 * (Figma: property-detail-page, node 116:2 → cards-grid 116:197).
 *
 * This is where a multi-unit property stops being one blurred average and
 * becomes a set of concrete choices. Each unit gets a card carrying the things
 * you choose between — which floor, what it includes, how big, how much —
 * because a unit *is* the thing being rented, and it deserves the same weight a
 * whole house gets elsewhere.
 *
 * Each card links through to that unit's own page.
 */

const MAX_FEATURES = 3;

/**
 * `unitNumber` is free text an owner typed, so it may already read "Unit 2" or
 * just "Unit". Prefixing blindly produced "Unit Unit 2".
 */
function unitHeading(unitNumber: string): string {
  return /^unit\b/i.test(unitNumber) ? unitNumber : `Unit ${unitNumber}`;
}

function availabilityText(unit: PublicUnit): string {
  if (unit.availableNow) return "Available";
  const date = new Date(unit.availableFrom!);
  return `Available ${date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  })}`;
}

/** "Penthouse · Floor 5" — the bold line under the unit's name. */
function unitMeta(unit: PublicUnit): string {
  const parts = [unit.unitType];
  if (typeof unit.floor === "number") parts.push(`Floor ${unit.floor}`);
  return parts.filter(Boolean).join(" · ");
}

/**
 * Total / available / occupied counts, badge row. Lives beside the gallery
 * actions (photo/video buttons) rather than the "Available units" heading,
 * so it reads as a summary of the whole property up top.
 */
export function UnitAvailabilityBadges({
  units,
  totalUnitCount,
}: {
  units: PublicUnit[];
  totalUnitCount: number;
}) {
  const occupiedCount = Math.max(totalUnitCount - units.length, 0);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <UnitStatBadge
        count={totalUnitCount}
        label={totalUnitCount === 1 ? "unit" : "units"}
        dotClassName="bg-[#64748b] dark:bg-[#9aa7bd]"
      />
      <UnitStatBadge count={units.length} label="available" dotClassName="bg-[#00b8c4]" />
      <UnitStatBadge count={occupiedCount} label="occupied" dotClassName="bg-amber-500" />
    </div>
  );
}

function UnitStatBadge({
  count,
  label,
  dotClassName,
}: {
  count: number;
  label: string;
  dotClassName: string;
}) {
  return (
    <span
      className={cn(
        fontDM,
        "flex shrink-0 items-center gap-1.5 rounded-full border border-[#e4e4e4] bg-white px-3 py-1.5 text-[12px] font-bold tabular-nums text-[#1a1a1a] dark:border-[#2d374b] dark:bg-[#1a2333] dark:text-[#e8ecf3]",
      )}
    >
      <span className={cn("size-1.5 rounded-full", dotClassName)} />
      {count} {label}
    </span>
  );
}

/** Availability pill, top-right of the card's title row (131:470). */
function AvailabilityPill({ unit }: { unit: PublicUnit }) {
  return (
    <span
      className={cn(
        fontDM,
        "flex shrink-0 items-center gap-[4.5px] rounded-full border border-[#e4e4e4] bg-white px-[9px] py-[4.5px] text-[10px] font-bold text-[#1a1a1a] dark:border-[#2d374b] dark:bg-[#1a2333] dark:text-[#e8ecf3]",
      )}
    >
      <span
        className={cn(
          "size-[6px] rounded-full",
          unit.availableNow ? "bg-emerald-500" : "bg-amber-500",
        )}
      />
      {availabilityText(unit)}
    </span>
  );
}

function UnitCard({ unit, href }: { unit: PublicUnit; href: string }) {
  const heading = unitHeading(unit.unitNumber);
  const features = unit.features.slice(0, MAX_FEATURES).join(" · ");
  const specs = [
    { icon: Bed, label: `${unit.beds} ${unit.beds === 1 ? "Bed" : "Beds"}` },
    { icon: Bath, label: `${unit.baths} ${unit.baths === 1 ? "Bath" : "Baths"}` },
    { icon: Maximize, label: formatSqft(unit.sqft) },
  ];

  return (
    <article className="relative flex w-full shrink-0 flex-col items-start gap-5 overflow-hidden rounded-[20px] bg-white py-4 pl-4 pr-5 shadow-[0px_9px_24px_0px_rgba(0,0,0,0.05)] transition-shadow hover:shadow-[0px_14px_32px_0px_rgba(0,0,0,0.09)] dark:bg-[#111826] dark:shadow-none dark:hover:shadow-none sm:flex-row">
      <Link
        href={href}
        aria-label={`View ${heading}`}
        className="absolute inset-0 z-[1] rounded-[20px]"
      />

      {/* media (116:199) — the photo carries no overlays; every fact about the
          unit reads in one column on the right. */}
      <div className="relative h-[207px] w-full shrink-0 overflow-hidden rounded-[16px] sm:w-[280px]">
        <Image
          src={unit.images[0]}
          alt={heading}
          fill
          sizes="(max-width: 640px) 100vw, 280px"
          className="object-cover"
        />
      </div>

      {/* cbody (116:207) */}
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-[10px] pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3
            className={cn(
              fontInstrument,
              "min-w-0 truncate text-[18px] font-semibold text-[#111] dark:text-[#e8ecf3]",
            )}
          >
            {heading}
          </h3>
          <AvailabilityPill unit={unit} />
        </div>
        <p className="text-[13.5px] font-bold capitalize text-[#475467] dark:text-[#9aa7bd]">
          {unitMeta(unit)}
        </p>
        {features && (
          <p className="line-clamp-3 text-[13.5px] leading-[22px] text-[#475467] dark:text-[#9aa7bd]">
            {features}
          </p>
        )}
        <p className="truncate text-[12px] text-[#a2a2a2] dark:text-[#7d8aa0]">
          Security deposit {formatPrice(unit.deposit)}
        </p>
        <div className="h-px w-full bg-[#eaecf0] dark:bg-[#232c3d]" />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-4 tabular-nums">
            {specs.map(({ icon: Icon, label }) => (
              <span
                key={label}
                className="flex items-center gap-1 text-[12.5px] font-semibold text-[#475467] dark:text-[#9aa7bd]"
              >
                <Icon className="size-[14px]" />
                {label}
              </span>
            ))}
          </div>
          <span
            className={cn(
              fontDM,
              "text-[14px] font-bold tabular-nums text-[#1a1a1a] dark:text-[#e8ecf3]",
            )}
          >
            {formatPrice(unit.rent)}/mo
          </span>
        </div>
      </div>
    </article>
  );
}

export function UnitPicker({
  propertyId,
  units,
  totalUnitCount,
  heading,
  className,
}: {
  propertyId: string;
  units: PublicUnit[];
  totalUnitCount: number;
  /** Editable via /dashboard/public-site; defaults to "Available units". */
  heading: string;
  className?: string;
}) {
  const headingRow = (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className={cn(fontOutfit, "text-[22px] font-bold text-[#0f172a] dark:text-[#e8ecf3]")}>
        {heading}
      </h2>
      {units.length > 0 && (
        <p className="text-[14px] tabular-nums text-[#64748b] dark:text-[#9aa7bd]">
          {units.length} of {totalUnitCount}{" "}
          {totalUnitCount === 1 ? "unit" : "units"} ·{" "}
          {formatPrice(Math.min(...units.map((unit) => unit.rent)))}
          {units.length > 1 &&
            `–${formatPrice(Math.max(...units.map((unit) => unit.rent)))}`}
        </p>
      )}
    </div>
  );

  if (units.length === 0) {
    return (
      <section id="units" className={cn("flex w-full flex-col gap-5 scroll-mt-24", className)}>
        {headingRow}
        <div className="rounded-[20px] bg-white/60 p-8 text-center shadow-[0px_9px_24px_0px_rgba(0,0,0,0.05)] dark:bg-[#111826]/60 dark:shadow-none">
          <p className={cn(fontInstrument, "text-[16.5px] font-semibold text-[#111] dark:text-[#e8ecf3]")}>
            Every unit here is currently leased
          </p>
          <p className="mt-1 text-[13.5px] text-[#475467] dark:text-[#9aa7bd]">
            Contact the owner to be told when one opens up.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      id="units"
      className={cn("flex w-full flex-col gap-5 scroll-mt-24 lg:w-[713px]", className)}
    >
      {headingRow}
      {/* The design clips this column at 763px; scrolling is what that means
          for a building with more units than fit. Scrolling also clips on the
          cross axis, which would shear the cards' shadows flat against the
          column edges — the inset padding is the room they need, and the
          negative margin keeps the cards themselves at the design's width. */}
      <div className="flex flex-col gap-5 lg:-m-8 lg:max-h-[827px] lg:overflow-y-auto lg:p-8">
        {units.map((unit) => (
          <UnitCard
            key={unit.id}
            unit={unit}
            href={`/properties/${propertyId}/units/${unit.id}`}
          />
        ))}
      </div>
    </section>
  );
}
