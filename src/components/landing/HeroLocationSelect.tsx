"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { fontDM } from "@/components/landing/fonts";
import { LocationSelect } from "@/components/landing/LocationSelect";
import type { ListingFacets } from "@/lib/listings/types";

/**
 * The hero's Location column: the shared LocationSelect, wired for a form
 * rather than for the URL.
 *
 * The hero form is still a plain GET form. The chosen place is carried by a
 * hidden `location` input — exactly the query key parseListingFilters reads —
 * so submitting stays a normal navigation to /properties. An untouched field
 * submits `location=`, which that parser treats as "off": the same contract the
 * native input it replaced had.
 */
export function HeroLocationSelect({
  id,
  name,
  options,
  placeholder,
}: {
  id: string;
  name: string;
  options: ListingFacets["locations"];
  placeholder: string;
}) {
  const [value, setValue] = useState("");

  return (
    <>
      <input type="hidden" name={name} value={value} />
      <LocationSelect
        id={id}
        value={value}
        onChange={setValue}
        suggestions={options}
        placeholder={placeholder}
        className="w-full"
        // Strips the Button's own shell — border, card surface, shadow, height
        // and padding — so the trigger reads as the bare field it replaces and
        // sits on the search bar's rhythm rather than boxing itself off inside
        // it. `has-[>svg]:px-0` is not redundant: the size variant sets that
        // modifier's padding separately, and a plain `px-0` cannot merge it.
        triggerClassName={cn(
          fontDM,
          "h-auto w-full justify-between gap-2 rounded-none border-0 bg-transparent p-0 shadow-none backdrop-blur-none has-[>svg]:px-0",
          "text-[13.5px] font-semibold",
          "hover:border-0 hover:bg-transparent hover:shadow-none",
          "active:scale-100 focus-visible:ring-0 focus-visible:underline",
          // The combobox's own chevron, sized and coloured like the ones the
          // price and bedroom columns draw so the three line up down the bar.
          "[&>svg]:ml-0 [&>svg]:size-3.5 [&>svg]:opacity-100 [&>svg]:text-mk-muted",
          // Both states pinned, hover included: the outline variant otherwise
          // swaps in `accent-foreground` on hover, which the base colour here
          // cannot merge away.
          value
            ? "text-mk-ink hover:text-mk-ink"
            : "text-mk-faint hover:text-mk-faint",
        )}
        contentClassName={cn(fontDM, "rounded-2xl")}
      />
    </>
  );
}
