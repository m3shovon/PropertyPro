"use client";

/**
 * PropertyPro - Address search, Nominatim (OpenStreetMap) implementation
 *
 * The Leaflet-side counterpart to Google Places: same job, same output shape,
 * no API key and no billing account.
 *
 * Two honest differences from Places, both surfaced in the UI rather than
 * hidden. Nominatim has no incremental "autocomplete" mode — it is a search
 * endpoint, so results appear after a debounce rather than on every keystroke.
 * And its usage policy caps callers at roughly one request per second, which
 * is why the debounce is deliberately long and why typing fewer than three
 * characters searches nothing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  NOMINATIM_DEBOUNCE_MS,
  NOMINATIM_MIN_QUERY_LENGTH,
  NOMINATIM_SEARCH_URL,
  SINGLE_PROPERTY_ZOOM,
} from "@/lib/maps/config";
import { LeafletPinPicker } from "./LeafletPinPicker";
import type { IGeoPoint } from "@/types";
import type { AddressSearchProps, ResolvedAddress } from "./shared";

/** The subset of the Nominatim response this form uses. */
interface NominatimResult {
  place_id: number;
  osm_type?: string;
  osm_id?: number;
  display_name: string;
  lat: string;
  lon: string;
  address?: Record<string, string>;
}

/**
 * Nominatim's address object is keyed by OSM tag, and which keys are present
 * varies by country and by how the place was mapped. Each field below falls
 * through the plausible tags in order of specificity.
 */
function toResolvedAddress(result: NominatimResult): ResolvedAddress {
  const a = result.address ?? {};

  const street = [a.house_number, a.road].filter(Boolean).join(" ");

  return {
    street: street || a.road || a.neighbourhood || result.display_name.split(",")[0] || "",
    city: a.city || a.town || a.village || a.municipality || a.suburb || a.county || "",
    // No short-code equivalent here — OSM stores the full name.
    state: a.state || a.province || a.region || "",
    zipCode: a.postcode || "",
    country: a.country || "",
    coordinates: { lat: Number(result.lat), lng: Number(result.lon) },
    // OSM's stable identifier is the type/id pair, not place_id (which is
    // local to a Nominatim instance and changes when it re-imports).
    placeId:
      result.osm_type && result.osm_id
        ? `${result.osm_type}/${result.osm_id}`
        : undefined,
    formattedAddress: result.display_name,
  };
}

export function NominatimSearch({
  onAddressSelect,
  onCoordinatesChange,
  value,
  placeholder,
  hint,
}: AddressSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NominatimResult[]>([]);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState<IGeoPoint | undefined>(value);

  const containerRef = useRef<HTMLDivElement>(null);
  // Guards against a slow earlier request resolving after a newer one and
  // overwriting fresher results.
  const requestSeq = useRef(0);
  /**
   * Picking a suggestion writes its full text into the box, which is itself a
   * query change. Without this the effect below would search for the address
   * the user just chose and pop the list straight back open over the map —
   * and spend another request against Nominatim's rate limit doing it.
   */
  const skipNextSearch = useRef(false);

  useEffect(() => {
    if (value) setPosition(value);
  }, [value]);

  // --- Debounced search -----------------------------------------------------
  useEffect(() => {
    if (skipNextSearch.current) {
      skipNextSearch.current = false;
      setSearching(false);
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length < NOMINATIM_MIN_QUERY_LENGTH) {
      setResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const seq = ++requestSeq.current;

    const timer = setTimeout(async () => {
      try {
        const url = new URL(NOMINATIM_SEARCH_URL);
        url.searchParams.set("q", trimmed);
        url.searchParams.set("format", "jsonv2");
        url.searchParams.set("addressdetails", "1");
        url.searchParams.set("limit", "6");

        const response = await fetch(url, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
        const body = (await response.json()) as NominatimResult[];

        if (seq !== requestSeq.current) return;
        setResults(Array.isArray(body) ? body : []);
        setOpen(true);
        setFailed(false);
      } catch {
        if (seq !== requestSeq.current) return;
        setResults([]);
        setFailed(true);
      } finally {
        if (seq === requestSeq.current) setSearching(false);
      }
    }, NOMINATIM_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [query]);

  // Close the suggestion list on an outside click.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const handlePick = useCallback(
    (result: NominatimResult) => {
      const resolved = toResolvedAddress(result);
      skipNextSearch.current = true;
      setQuery(resolved.formattedAddress ?? "");
      setPosition(resolved.coordinates);
      setResults([]);
      setOpen(false);
      onAddressSelect(resolved);
    },
    [onAddressSelect],
  );

  const handleDrag = useCallback(
    (next: IGeoPoint) => {
      setPosition(next);
      onCoordinatesChange(next);
    },
    [onCoordinatesChange],
  );

  return (
    <div ref={containerRef} className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="address-autocomplete"
          className="pl-9"
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
        />
        {searching && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}

        {open && results.length > 0 && (
          <ul className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-md">
            {results.map((result) => (
              <li key={result.place_id}>
                <button
                  type="button"
                  onClick={() => handlePick(result)}
                  className="w-full rounded-sm px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {result.display_name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {failed
          ? "Address search is unavailable right now — fill the fields below manually."
          : hint}
      </p>

      <div className={cn(position ? "block" : "hidden")}>
        <LeafletPinPicker
          position={position}
          zoom={SINGLE_PROPERTY_ZOOM}
          onChange={handleDrag}
        />
      </div>
    </div>
  );
}
