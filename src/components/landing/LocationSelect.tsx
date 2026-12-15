"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "@/components/ui/searchable-select";
import type { ListingFacets } from "@/lib/listings/types";

/**
 * The place picker shared by the hero and the listings browser, over the
 * product's own SearchableSelect.
 *
 * Both used to be a native `<datalist>`, which the browser drew in its own
 * chrome — an OS-dark panel over a light site, unstyleable — and which never
 * showed that a place had actually been taken. This is the same combobox the
 * dashboard uses: the popover is on the site's surface, search matches every
 * term ("aus tx" finds Austin, TX), and the current choice is ticked.
 *
 * Controlled on purpose. The two callers commit differently — the hero holds
 * the value until its GET form is submitted, the browser writes it to the URL
 * on the spot — and neither wants this component to have an opinion about it.
 */
export function LocationSelect({
  id,
  value,
  onChange,
  suggestions,
  placeholder,
  className,
  triggerClassName,
  contentClassName,
}: {
  id?: string;
  /** "" means no place filter. */
  value: string;
  onChange: (value: string) => void;
  /** Real places from the portfolio, already labelled "City, State". */
  suggestions: ListingFacets["locations"];
  placeholder: string;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
}) {
  // Matched case-insensitively so a URL carrying "austin, tx" selects the
  // "Austin, TX" the list offers instead of sitting beside it as a second,
  // near-identical entry.
  const canonical = useMemo(
    () =>
      value
        ? suggestions.find(
            (place) => place.label.toLowerCase() === value.toLowerCase(),
          )?.label
        : undefined,
    [suggestions, value],
  );

  const resolved = canonical ?? value;

  const options = useMemo(() => {
    // The value IS the label: /properties matches location as text, so the
    // suggestions need no id of their own.
    const list: SearchableSelectOption[] = suggestions.map((place) => ({
      value: place.label,
      label: place.label,
    }));

    // A URL can carry a place this list does not have — a link shared before a
    // property was delisted, or a ZIP typed back when this was a free-text
    // field. Carried as an option so the trigger shows the filter that is
    // genuinely applied rather than falling back to its placeholder and
    // reading as "Anywhere" over a filtered set of results.
    if (resolved && !canonical) {
      list.unshift({ value: resolved, label: resolved });
    }

    return list;
  }, [suggestions, resolved, canonical]);

  return (
    <SearchableSelect
      id={id}
      value={resolved}
      onValueChange={onChange}
      options={options}
      placeholder={placeholder}
      searchPlaceholder={placeholder}
      className={className}
      triggerClassName={triggerClassName}
      // The popover otherwise takes the trigger's width, and these triggers are
      // one narrow column of a filter bar — "London, London" came back as
      // "London, Lon…". A floor on the width beats the inline one the
      // SearchableSelect sets, and still fits the narrowest phone.
      contentClassName={cn("min-w-[240px]", contentClassName)}
    />
  );
}
