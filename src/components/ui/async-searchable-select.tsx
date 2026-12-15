"use client";

/**
 * PropertyPro - Server-searched combobox
 *
 * Use this instead of <SearchableSelect> whenever the option set can outgrow a
 * single API page. SearchableSelect filters an array it was handed; if that
 * array is one page of a paginated endpoint, the search physically cannot find
 * anything beyond it.
 *
 * Here the *server* does the searching and returns the top N matches, so the
 * browser never holds more than N options no matter how large the collection.
 *
 * Three things this handles that a naive async combobox gets wrong:
 *
 *  1. Debounce — one request per pause in typing, not one per keystroke.
 *  2. Stale responses — an AbortController plus a request sequence number, so a
 *     slow response for "an" can never overwrite the results for "annie".
 *  3. Selected-value hydration — the saved value's label is fetched separately.
 *     Without this an edit form shows a blank picker for a perfectly valid id,
 *     because that record was never in any search result.
 */

import * as React from "react";
import { Check, ChevronsUpDown, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from "@/components/ui/command";
import { CommandItem } from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export interface AsyncSelectOption {
  value: string;
  label: string;
  subtitle?: string;
}

interface AsyncSearchableSelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  /** Server search. Must honour the AbortSignal. */
  fetchOptions: (
    search: string,
    signal: AbortSignal
  ) => Promise<AsyncSelectOption[]>;
  /** Resolve the label for an already-selected id (edit forms). */
  hydrateValue?: (
    value: string,
    signal: AbortSignal
  ) => Promise<AsyncSelectOption | null>;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  loadingMessage?: string;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
  debounceMs?: number;
}

export function AsyncSearchableSelect({
  id,
  value,
  onValueChange,
  fetchOptions,
  hydrateValue,
  placeholder = "Select...",
  searchPlaceholder = "Type to search...",
  emptyMessage = "No results found.",
  loadingMessage = "Searching...",
  className,
  triggerClassName,
  disabled = false,
  debounceMs = 250,
}: AsyncSearchableSelectProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [options, setOptions] = React.useState<AsyncSelectOption[]>([]);
  const [isLoading, setIsLoading] = React.useState(false);

  // Label for the current value, even when it is absent from `options`.
  const [selected, setSelected] = React.useState<AsyncSelectOption | null>(null);

  // Monotonic request id. Only the newest in-flight request may write state —
  // aborting is not enough, an already-resolved promise can still land late.
  const requestSeq = React.useRef(0);

  // Keep fetchOptions/hydrateValue out of effect deps: callers pass inline
  // arrows, which would re-trigger the effect on every render.
  const fetchRef = React.useRef(fetchOptions);
  const hydrateRef = React.useRef(hydrateValue);
  React.useEffect(() => {
    fetchRef.current = fetchOptions;
    hydrateRef.current = hydrateValue;
  });

  // --- Search (debounced, only while open) ---------------------------------
  React.useEffect(() => {
    if (!open) return;

    const seq = ++requestSeq.current;
    const controller = new AbortController();
    setIsLoading(true);

    const timer = setTimeout(async () => {
      try {
        const results = await fetchRef.current(search, controller.signal);
        if (seq === requestSeq.current) setOptions(results ?? []);
      } catch (error) {
        if ((error as Error)?.name !== "AbortError" && seq === requestSeq.current) {
          setOptions([]);
        }
      } finally {
        if (seq === requestSeq.current) setIsLoading(false);
      }
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, open, debounceMs]);

  // --- Hydrate the selected value ------------------------------------------
  React.useEffect(() => {
    if (!value) {
      setSelected(null);
      return;
    }
    // Already known, either from a search result or a previous hydration.
    const known = options.find((o) => o.value === value);
    if (known) {
      setSelected(known);
      return;
    }
    if (selected?.value === value || !hydrateRef.current) return;

    const controller = new AbortController();
    hydrateRef
      .current(value, controller.signal)
      .then((option) => {
        if (option) setSelected(option);
      })
      .catch(() => {
        /* leave the placeholder rather than crashing the form */
      });

    return () => controller.abort();
  }, [value, options, selected?.value]);

  const handleSelect = (option: AsyncSelectOption) => {
    if (option.value === value) {
      onValueChange("");
      setSelected(null);
    } else {
      onValueChange(option.value);
      setSelected(option); // label is available immediately, no refetch
    }
    setOpen(false);
  };

  return (
    <div className={className}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            id={id}
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className={cn(
              "w-full justify-between font-normal",
              !value && "text-muted-foreground",
              triggerClassName
            )}
          >
            <span className="truncate">
              {selected ? selected.label : placeholder}
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="p-0"
          align="start"
          style={{ width: "var(--radix-popover-trigger-width)" }}
        >
          {/* shouldFilter={false}: the server already filtered. Leaving cmdk's
              client filter on would re-filter the server's top-N and hide
              legitimate matches (e.g. an email match whose name doesn't match). */}
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={searchPlaceholder}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              {isLoading && (
                <div className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {loadingMessage}
                </div>
              )}

              {!isLoading && options.length === 0 && (
                <CommandEmpty>{emptyMessage}</CommandEmpty>
              )}

              {!isLoading && options.length > 0 && (
                <CommandGroup>
                  {options.map((option) => (
                    <CommandItem
                      key={option.value}
                      value={option.value}
                      onSelect={() => handleSelect(option)}
                      className="flex items-center gap-3 py-2.5 px-2 cursor-pointer"
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">
                          {option.label}
                        </p>
                        {option.subtitle && (
                          <p className="text-xs text-muted-foreground truncate">
                            {option.subtitle}
                          </p>
                        )}
                      </div>
                      <Check
                        className={cn(
                          "h-4 w-4 shrink-0",
                          value === option.value ? "opacity-100" : "opacity-0"
                        )}
                      />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
