"use client";

/**
 * PropertyPro - Address search, Google Places implementation
 *
 * Built on `PlaceAutocompleteElement`, not the older
 * `google.maps.places.Autocomplete`. That is not a style preference: as of
 * 1 March 2025 the legacy class is unavailable to *new* API keys, so it fails
 * on exactly the keys this product's buyers create. It still works on older
 * keys, which is what makes the breakage so easy to miss in development.
 *
 * Picking a suggestion fills the property form's address fields and resolves
 * the coordinates the public maps need. Geocoding happens here, in front of
 * the owner, rather than on the server: they are the one who can tell "150
 * Rivergate Ave" from "150 Rivergate Ct", and they are standing right here
 * when they pick.
 *
 * The map below is a correction affordance, not decoration. Geocoders
 * routinely land a pin on the centroid of a large parcel or the wrong end of a
 * long street; dragging the marker writes the corrected position back. The
 * typed address is never overwritten by a drag — only the coordinates move.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGoogleMaps } from "@/lib/maps/use-google-maps";
import { GOOGLE_MAPS_MAP_ID, SINGLE_PROPERTY_ZOOM } from "@/lib/maps/config";
import type { IGeoPoint } from "@/types";
import type { AddressSearchProps, ResolvedAddress } from "./shared";

/** Fields fetched per selection. Google bills by field set, so keep it tight. */
const PLACE_FIELDS = [
  "addressComponents",
  "location",
  "formattedAddress",
  "id",
  "displayName",
];

/**
 * The new Place API returns components as `{ longText, shortText, types }` —
 * the old one used `long_name`/`short_name`. This pulls out the pieces our
 * schema stores; `street` is number + route recombined, because the form has
 * one street line rather than Google's two components.
 */
function extractAddress(
  place: google.maps.places.Place,
): Omit<ResolvedAddress, "coordinates"> {
  const components = place.addressComponents ?? [];
  const get = (type: string, useShort = false): string => {
    const match = components.find((component) =>
      component.types.includes(type),
    );
    if (!match) return "";
    return (useShort ? match.shortText : match.longText) ?? "";
  };

  const street = [get("street_number"), get("route")].filter(Boolean).join(" ");

  return {
    // A place with no street components (a neighbourhood, a landmark) still
    // has a name worth keeping rather than leaving the field blank.
    street: street || place.displayName || "",
    city:
      get("locality") ||
      get("postal_town") ||
      get("sublocality_level_1") ||
      get("administrative_area_level_2"),
    state: get("administrative_area_level_1", true),
    zipCode: get("postal_code"),
    country: get("country"),
    placeId: place.id,
    formattedAddress: place.formattedAddress ?? undefined,
  };
}

export function GooglePlacesSearch({
  onAddressSelect,
  onCoordinatesChange,
  value,
  placeholder,
  hint,
  apiKey,
}: AddressSearchProps & { apiKey: string }) {
  const status = useGoogleMaps(apiKey);
  const slotRef = useRef<HTMLDivElement>(null);
  const mapNodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markerRef = useRef<google.maps.marker.AdvancedMarkerElement | null>(null);
  const [position, setPosition] = useState<IGeoPoint | undefined>(value);
  const [failed, setFailed] = useState(false);

  // Callbacks arrive fresh each render from the parent form; holding them in a
  // ref keeps the Google listeners (bound once) from capturing a stale closure.
  const handlersRef = useRef({ onAddressSelect, onCoordinatesChange });
  handlersRef.current = { onAddressSelect, onCoordinatesChange };

  const focusMap = useCallback((next: IGeoPoint) => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.position = next;
    map.panTo(next);
    if ((map.getZoom() ?? 0) < SINGLE_PROPERTY_ZOOM) {
      map.setZoom(SINGLE_PROPERTY_ZOOM);
    }
  }, []);

  // --- Autocomplete element -------------------------------------------------
  useEffect(() => {
    if (status !== "ready" || !slotRef.current) return;

    const slot = slotRef.current;
    const element = new google.maps.places.PlaceAutocompleteElement();
    // The element renders its own input; make it fill our field slot.
    element.style.width = "100%";
    if (placeholder) {
      // Not a documented property on the element, but it forwards unknown
      // attributes to its inner input, and an empty box with no prompt is a
      // worse failure than an ignored attribute.
      element.setAttribute("placeholder", placeholder);
    }
    slot.appendChild(element);

    const onSelect = async (event: Event) => {
      try {
        const prediction = (
          event as google.maps.places.PlacePredictionSelectEvent
        ).placePrediction;
        const place = prediction.toPlace();
        await place.fetchFields({ fields: PLACE_FIELDS });

        const location = place.location;
        // A prediction with no resolvable location is not an address we can
        // pin; leave the form untouched rather than writing half of one.
        if (!location) return;

        const coordinates = { lat: location.lat(), lng: location.lng() };
        setPosition(coordinates);
        focusMap(coordinates);
        handlersRef.current.onAddressSelect({
          ...extractAddress(place),
          coordinates,
        });
        setFailed(false);
      } catch {
        setFailed(true);
      }
    };

    element.addEventListener("gmp-select", onSelect);

    return () => {
      element.removeEventListener("gmp-select", onSelect);
      element.remove();
    };
  }, [status, placeholder, focusMap]);

  // --- Map + draggable marker ----------------------------------------------
  useEffect(() => {
    if (status !== "ready" || !mapNodeRef.current || mapRef.current) return;

    const center = position ?? { lat: 39.8283, lng: -98.5795 };
    const map = new google.maps.Map(mapNodeRef.current, {
      center,
      zoom: position ? SINGLE_PROPERTY_ZOOM : 3,
      mapId: GOOGLE_MAPS_MAP_ID,
      disableDefaultUI: true,
      zoomControl: true,
      // Two-finger/ctrl to zoom, so scrolling the long property form doesn't
      // get captured by the map when the cursor passes over it.
      gestureHandling: "cooperative",
    });

    const marker = new google.maps.marker.AdvancedMarkerElement({
      map,
      position: center,
      gmpDraggable: true,
    });

    marker.addListener("dragend", () => {
      const next = marker.position as google.maps.LatLngLiteral | null;
      if (!next) return;
      const coordinates = { lat: next.lat, lng: next.lng };
      setPosition(coordinates);
      handlersRef.current.onCoordinatesChange(coordinates);
    });

    mapRef.current = map;
    markerRef.current = marker;
  }, [status, position]);

  // An edit form may resolve its saved value after the map mounts.
  useEffect(() => {
    if (value && status === "ready") {
      setPosition(value);
      focusMap(value);
    }
  }, [value, status, focusMap]);

  return (
    <>
      <div className="relative">
        {/* Google's web component is appended here.
            Its internals sit behind a CLOSED shadow root, so no descendant
            selector — Tailwind's `[&_input]:` included — can reach the input,
            and `element.shadowRoot` is null. Only the host element is ours to
            style, which is why sizing happens on the element itself above.
            The component ships its own input styling and it matches the form
            closely enough; fighting it would mean replacing it wholesale. */}
        <div ref={slotRef} />
        {status === "loading" && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        {status === "error" || failed
          ? "Address search is unavailable right now — fill the fields below manually."
          : hint}
      </p>

      {/* Only shown once there is something to correct. */}
      <div
        ref={mapNodeRef}
        className={cn(
          "h-[220px] w-full overflow-hidden rounded-xl border border-border",
          position && status === "ready" ? "block" : "hidden",
        )}
      />
    </>
  );
}
