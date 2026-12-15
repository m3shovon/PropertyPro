"use client";

/**
 * PropertyPro - Address search dispatcher
 *
 * Sits above the street/city/state/zip inputs in the property form and fills
 * them from a picked suggestion, along with the coordinates the public maps
 * need.
 *
 * Which search backs it follows the configured map provider, so an install
 * never mixes Google's geocoder with OpenStreetMap tiles: Google → Places,
 * Leaflet → Nominatim, disabled → nothing at all, and the form keeps its plain
 * address fields.
 */

import dynamic from "next/dynamic";
import { Loader2, MapPin } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useMapsConfig } from "@/lib/maps/use-maps-config";
import type { AddressSearchProps } from "./address/shared";

export type { ResolvedAddress } from "./address/shared";

const Loading = () => (
  <div className="flex h-10 items-center px-3">
    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
  </div>
);

// Only the active provider's implementation is downloaded — an install on
// Leaflet never ships the Google integration, and vice versa.
const NominatimSearch = dynamic(
  () => import("./address/NominatimSearch").then((m) => m.NominatimSearch),
  { ssr: false, loading: Loading },
);

const GooglePlacesSearch = dynamic(
  () => import("./address/GooglePlacesSearch").then((m) => m.GooglePlacesSearch),
  { ssr: false, loading: Loading },
);

export function AddressAutocomplete(props: AddressSearchProps) {
  const config = useMapsConfig();

  // Maps turned off, or the configuration has not arrived yet. Rendering
  // nothing is right for both: the form below is complete on its own, and a
  // search box that appears a beat late is worse than one that never does.
  if (!config || config.provider === "disabled") return null;

  const useGoogle = config.provider === "google" && Boolean(config.googleApiKey);

  return (
    <div className="md:col-span-2 space-y-2">
      <Label htmlFor="address-autocomplete" className="flex items-center gap-2">
        <MapPin className="h-4 w-4" />
        {props.label}
      </Label>

      {useGoogle ? (
        <GooglePlacesSearch {...props} apiKey={config.googleApiKey} />
      ) : (
        <NominatimSearch {...props} />
      )}
    </div>
  );
}
