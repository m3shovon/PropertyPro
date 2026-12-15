"use client";

import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export interface SearchableSelectOption {
  value: string;
  label: string;
  subtitle?: string;
  badge?: string;
  icon?: React.ReactNode;
}

export interface SearchableSelectGroup {
  label: string;
  options: SearchableSelectOption[];
}

interface SearchableSelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options?: SearchableSelectOption[];
  groups?: SearchableSelectGroup[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  disabled?: boolean;
  /**
   * Ceiling on how many options are put in the DOM at once. Raise it only if a
   * list is small and every entry must be visible without typing.
   */
  maxRendered?: number;
  /** Shown when the list is truncated. `{shown}` / `{total}` are substituted. */
  truncatedMessage?: string;
}

/**
 * cmdk mounts every child before filtering them, so an unbounded option list
 * becomes an unbounded pile of DOM nodes: a few thousand tenants froze the
 * dropdown for seconds on open and again on each keystroke. Filtering is done
 * here instead (cmdk's own filter is switched off below) and the result is
 * capped, so cost tracks what is on screen rather than what was fetched.
 */
const DEFAULT_MAX_RENDERED = 50;

function matchesQuery(option: SearchableSelectOption, query: string) {
  if (!query) return true;

  const haystack = [option.label, option.subtitle, option.badge]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  // Every whitespace-separated term must appear somewhere, so "john oak"
  // finds "John Smith — Oak Street" regardless of field order.
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

export function SearchableSelect({
  id,
  value,
  onValueChange,
  options,
  groups,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyMessage = "No results found.",
  className,
  triggerClassName,
  contentClassName,
  disabled = false,
  maxRendered = DEFAULT_MAX_RENDERED,
  truncatedMessage,
}: SearchableSelectProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  // Build a flat lookup for the selected option
  const allOptions = React.useMemo(() => {
    if (options) return options;
    if (groups) return groups.flatMap((g) => g.options);
    return [];
  }, [options, groups]);

  // Resolved against the FULL list, never the truncated one — otherwise the
  // trigger would fall back to its placeholder as soon as the current selection
  // dropped out of the visible slice.
  const selectedOption = allOptions.find((opt) => opt.value === value);

  const visibleGroups = React.useMemo(() => {
    const source =
      groups ?? (options ? [{ label: "", options }] : []);

    let budget = maxRendered;
    const result: Array<{ label: string; options: SearchableSelectOption[] }> =
      [];

    for (const group of source) {
      if (budget <= 0) break;
      const matched = group.options.filter((opt) => matchesQuery(opt, query));
      if (matched.length === 0) continue;

      result.push({ label: group.label, options: matched.slice(0, budget) });
      budget -= Math.min(matched.length, budget);
    }

    return result;
  }, [groups, options, query, maxRendered]);

  const matchedCount = React.useMemo(
    () => allOptions.filter((opt) => matchesQuery(opt, query)).length,
    [allOptions, query],
  );

  const renderedCount = visibleGroups.reduce(
    (sum, group) => sum + group.options.length,
    0,
  );

  const handleSelect = (selectedValue: string) => {
    onValueChange(selectedValue === value ? "" : selectedValue);
    setOpen(false);
  };

  // Drop the query when the popover closes so reopening starts clean instead of
  // showing the previous search's narrowed list.
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setQuery("");
  };

  const renderOption = (opt: SearchableSelectOption) => (
    <CommandItem
      key={opt.value}
      value={opt.value}
      // Closes over the option rather than trusting the value cmdk hands back:
      // cmdk normalises item values (lower-cases them), which happens to be a
      // no-op for ObjectId hex but would silently corrupt any mixed-case value.
      onSelect={() => handleSelect(opt.value)}
      className="flex items-center gap-3 py-2.5 px-2 cursor-pointer"
    >
      {opt.icon && (
        <span className="shrink-0">{opt.icon}</span>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium truncate">{opt.label}</p>
        {opt.subtitle && (
          <p className="text-xs text-muted-foreground truncate">
            {opt.subtitle}
          </p>
        )}
        {opt.badge && (
          <p className="text-xs font-medium text-blue-600 truncate">
            {opt.badge}
          </p>
        )}
      </div>
      <Check
        className={cn(
          "h-4 w-4 shrink-0",
          value === opt.value ? "opacity-100" : "opacity-0"
        )}
      />
    </CommandItem>
  );

  return (
    <div className={className}>
      <Popover open={open} onOpenChange={handleOpenChange}>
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
            {selectedOption ? (
              <div className="flex items-center gap-2 min-w-0">
                {selectedOption.icon && (
                  <span className="shrink-0">{selectedOption.icon}</span>
                )}
                <span className="truncate">{selectedOption.label}</span>
              </div>
            ) : (
              <span>{placeholder}</span>
            )}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className={cn("p-0", contentClassName)}
          align="start"
          style={{ width: "var(--radix-popover-trigger-width)" }}
        >
          {/* shouldFilter={false}: filtering happens above so the rendered set
              can be capped. Leaving cmdk's filter on would mount every option
              first and only then hide most of them — the cost this avoids. */}
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={searchPlaceholder}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              {/* Plain node, not CommandEmpty: that component keys off cmdk's
                  internal filter state, which is disabled here. */}
              {renderedCount === 0 && (
                <div className="py-6 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </div>
              )}
              {visibleGroups.map((group, index) => (
                <CommandGroup
                  key={group.label || `group-${index}`}
                  heading={group.label || undefined}
                >
                  {group.options.map(renderOption)}
                </CommandGroup>
              ))}
              {matchedCount > renderedCount && (
                <div className="px-3 py-2 text-xs text-muted-foreground border-t">
                  {(
                    truncatedMessage ??
                    "Showing {shown} of {total} — keep typing to narrow."
                  )
                    .replace("{shown}", String(renderedCount))
                    .replace("{total}", String(matchedCount))}
                </div>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
