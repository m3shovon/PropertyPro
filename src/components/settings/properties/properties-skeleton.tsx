import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** `text-base` card title (h-4 icon + text) over the description lines. */
function CardHeaderSkeleton({
  titleWidth = "w-36",
  descriptionLines = 2,
}: {
  titleWidth?: string;
  descriptionLines?: 1 | 2;
}) {
  return (
    <CardHeader>
      <div className="flex items-center gap-2">
        <Skeleton className="h-4 w-4 rounded-md" />
        <Skeleton className={cn("h-4", titleWidth)} />
      </div>
      <div className="space-y-1.5">
        <Skeleton className="h-3.5 w-full max-w-lg" />
        {descriptionLines > 1 && <Skeleton className="h-3.5 w-2/3 max-w-sm" />}
      </div>
    </CardHeader>
  );
}

/** A vocabulary row: type name, built-in/custom badge, and its switch. */
function TypeRowSkeleton({ labelWidth }: { labelWidth: string }) {
  return (
    <div className="flex items-center justify-between rounded-md px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
      <div className="flex items-center gap-2">
        <Skeleton className={cn("h-4", labelWidth)} />
        {/* Badge is 26px: text-xs line-height 16 + py-1 (8) + border (2). It is
            the tallest item in the row, so it sets the row height — not the
            h-6 switch beside it. */}
        <Skeleton className="h-6.5 w-16 rounded-lg" />
      </div>
      <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
    </div>
  );
}

/** Label + `h-10` control, matching the field stack used by both grids. */
function FieldSkeleton({ labelWidth }: { labelWidth: string }) {
  return (
    <div className="space-y-1.5">
      <Skeleton className={cn("h-4", labelWidth)} />
      <Skeleton className="h-10 w-full rounded-md" />
    </div>
  );
}

/** One of the two `TypeListEditor` cards: rows, separator, add-row. */
function TypeListCardSkeleton({
  titleWidth,
  rowWidths,
  addLabelWidth,
}: {
  titleWidth: string;
  rowWidths: string[];
  addLabelWidth: string;
}) {
  return (
    <Card>
      <CardHeaderSkeleton titleWidth={titleWidth} />
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {rowWidths.map((width, index) => (
            <TypeRowSkeleton key={index} labelWidth={width} />
          ))}
        </div>

        <Separator />

        <div className="flex items-end gap-2">
          <div className="flex-1 space-y-1.5">
            <Skeleton className={cn("h-4", addLabelWidth)} />
            <Skeleton className="h-10 w-full rounded-md" />
          </div>
          <Skeleton className="h-10 w-24 shrink-0 rounded-xl" />
        </div>
      </CardContent>
    </Card>
  );
}

// Row counts and widths mirror the shipped defaults in
// src/lib/properties/property-config.ts — BUILT_IN_PROPERTY_TYPES,
// BUILT_IN_UNIT_TYPES and DEFAULT_AMENITIES — so a fresh install settles in
// place instead of jumping when the configuration arrives. An admin who has
// grown or trimmed a catalog still gets some reflow, but that is the
// configured case, not the default one; keep these lists in sync whenever the
// shipped defaults change.
const PROPERTY_TYPE_WIDTHS = [
  "w-24",
  "w-16",
  "w-14",
  "w-24",
  "w-28",
  "w-16",
  "w-14",
];
const UNIT_TYPE_WIDTHS = ["w-24", "w-16", "w-16", "w-24", "w-12", "w-16"];
// One entry per DEFAULT_AMENITIES row, in order, sized to its name.
const AMENITY_WIDTHS = [
  "w-14", // Parking
  "w-28", // In-Unit Laundry
  "w-20", // Central AC
  "w-28", // Central Heating
  "w-16", // Internet
  "w-16", // Furnished
  "w-28", // Hardwood Floors
  "w-20", // Dishwasher
  "w-24", // Balcony/Patio
  "w-28", // Walk-in Closets
  "w-24", // Pets Allowed
  "w-10", // Pool
  "w-24", // Fitness Center
  "w-16", // Elevator
  "w-14", // Storage
  "w-16", // Fireplace
];
const UNIT_DEFAULT_LABEL_WIDTHS = [
  "w-32",
  "w-20",
  "w-24",
  "w-28",
  "w-24",
  "w-32",
  "w-40",
];

/**
 * Shape-matched skeleton for Settings › Property Configuration, rendered under
 * the real (static) page header while the configuration loads. It mirrors the
 * actual layout — the two-up type-list cards, the amenity catalog rows and the
 * three-column defaults grid — so the page keeps its height instead of jumping
 * when data arrives.
 */
export function PropertyConfigurationSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading property configuration"
    >
      {/* Property types & unit types */}
      <div className="grid gap-6 lg:grid-cols-2">
        <TypeListCardSkeleton
          titleWidth="w-32"
          rowWidths={PROPERTY_TYPE_WIDTHS}
          addLabelWidth="w-32"
        />
        <TypeListCardSkeleton
          titleWidth="w-24"
          rowWidths={UNIT_TYPE_WIDTHS}
          addLabelWidth="w-32"
        />
      </div>

      {/* Amenity catalog */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-36" />
        <CardContent className="space-y-4">
          <div className="space-y-2">
            {AMENITY_WIDTHS.map((width, index) => (
              <div
                key={index}
                className="flex items-center gap-2 rounded-md px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none"
              >
                <div className="flex-1">
                  <Skeleton className={cn("h-4", width)} />
                </div>
                <Skeleton className="h-10 w-40 shrink-0 rounded-md" />
                <Skeleton className="h-8 w-8 shrink-0 rounded-xl" />
              </div>
            ))}
          </div>

          <Separator />

          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
            <Skeleton className="h-10 w-40 shrink-0 rounded-md" />
            <Skeleton className="h-10 w-24 shrink-0 rounded-xl" />
          </div>
        </CardContent>
      </Card>

      {/* New unit defaults */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-40" />
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {UNIT_DEFAULT_LABEL_WIDTHS.map((width, index) => (
            <FieldSkeleton key={index} labelWidth={width} />
          ))}
        </CardContent>
      </Card>

      {/* Action bar */}
      <div className="flex items-center justify-end gap-3">
        <Skeleton className="h-10 w-48 rounded-xl" />
      </div>

      <span className="sr-only">Loading property configuration…</span>
    </div>
  );
}
