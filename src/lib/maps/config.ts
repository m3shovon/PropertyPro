/**
 * PropertyPro - Map constants shared by both providers
 *
 * The *active* provider is not decided here — it lives in the database and is
 * resolved by `lib/services/maps-config.service.ts` on the server, or fetched
 * through `useMapsConfig()` in the browser. This module only holds the values
 * both providers agree on, so a pin looks the same whichever renders it.
 */

export type { MapProvider } from "@/lib/services/maps-config.service";

/** Zoom used when focusing a single property. */
export const SINGLE_PROPERTY_ZOOM = 15;

/** Padding, in pixels, when fitting several pins into view. */
export const BOUNDS_PADDING = 48;

/**
 * Google libraries requested on the loader URL. `places` backs the address
 * autocomplete; `marker` backs the advanced markers used for price pins.
 */
export const GOOGLE_MAPS_LIBRARIES = ["places", "marker"] as const;

/**
 * Map ID is required by AdvancedMarkerElement. Google's demo id renders the
 * default style without any cloud-side styling setup, so a fresh install does
 * not show an unstyled or erroring map.
 */
export const GOOGLE_MAPS_MAP_ID = "DEMO_MAP_ID";

/**
 * OpenStreetMap's standard tile server.
 *
 * Attribution is not optional — the ODbL licence requires it, and the OSM
 * Foundation's tile usage policy requires it too. `LeafletMapPane` always
 * renders it; do not remove it to gain a few pixels.
 *
 * That same policy also rules these tiles out for heavy production traffic.
 * A busy install should point this at its own tile cache or a commercial host
 * (Carto, Thunderforest, MapTiler) — one string to change.
 */
export const OSM_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/**
 * Nominatim, OSM's geocoder — the Leaflet-side counterpart to Google Places
 * Autocomplete.
 *
 * Its usage policy caps callers at one request per second and requires an
 * identifiable app. `NominatimAutocomplete` debounces to honour the former.
 * Like the tiles, a high-volume install should self-host or use a commercial
 * geocoder rather than leaning on the public endpoint.
 */
export const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";
export const NOMINATIM_MIN_QUERY_LENGTH = 3;
export const NOMINATIM_DEBOUNCE_MS = 600;
