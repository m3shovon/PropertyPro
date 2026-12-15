"use client";

/**
 * PropertyPro - Google Maps rendering pane
 *
 * One of the two interchangeable implementations behind `PropertyMap`; the
 * Leaflet one is its sibling. Both take the same `MapPin[]` and honour the
 * same behaviour — single pin centres, several fit bounds, the active pin
 * inverts and rises — so switching provider changes nothing a visitor can
 * describe except the tiles.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useGoogleMaps } from "@/lib/maps/use-google-maps";
import {
  BOUNDS_PADDING,
  GOOGLE_MAPS_MAP_ID,
  SINGLE_PROPERTY_ZOOM,
} from "@/lib/maps/config";
import { pinLabel, type MapPaneProps } from "./shared";

/**
 * Pin markup. Built as a DOM node rather than a React portal because
 * AdvancedMarkerElement owns its content element's lifecycle.
 */
function createPinElement(text: string, active: boolean, title?: string) {
  const el = document.createElement("div");
  el.className = [
    "rounded-full border-2 px-[13px] py-[7px] text-[12.5px] font-bold tabular-nums shadow-lg transition-colors",
    active
      ? "border-[#101828] bg-white text-[#101828]"
      : "border-white bg-[#101828] text-white",
  ].join(" ");
  el.textContent = text;
  if (title) el.title = title;
  return el;
}

export function GoogleMapPane({
  pins,
  className,
  activeId = null,
  zoom = SINGLE_PROPERTY_ZOOM,
  apiKey,
}: MapPaneProps & { apiKey: string }) {
  const status = useGoogleMaps(apiKey);
  const nodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef(
    new Map<string, google.maps.marker.AdvancedMarkerElement>(),
  );
  const [ready, setReady] = useState(false);

  // Re-running the marker effect must not depend on a fresh array identity
  // each render — key off the pin data itself.
  const signature = useMemo(
    () =>
      pins
        .map((p) => `${p.id}:${p.coordinates.lat},${p.coordinates.lng}:${p.price}`)
        .join("|"),
    [pins],
  );

  useEffect(() => {
    if (status !== "ready" || !nodeRef.current || mapRef.current) return;

    mapRef.current = new google.maps.Map(nodeRef.current, {
      center: pins[0]?.coordinates ?? { lat: 0, lng: 0 },
      zoom,
      mapId: GOOGLE_MAPS_MAP_ID,
      disableDefaultUI: true,
      zoomControl: true,
      // The map sits inside a scrolling marketing page; swallowing wheel
      // events would trap the reader.
      gestureHandling: "cooperative",
    });
    setReady(true);
  }, [status, zoom, pins]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;

    const markers = markersRef.current;
    const seen = new Set<string>();

    for (const pin of pins) {
      seen.add(pin.id);
      const existing = markers.get(pin.id);
      if (existing) {
        existing.position = pin.coordinates;
        continue;
      }

      const marker = new google.maps.marker.AdvancedMarkerElement({
        map,
        position: pin.coordinates,
        content: createPinElement(pinLabel(pin), pin.id === activeId, pin.label),
        title: pin.label ?? "",
      });

      if (pin.href) {
        marker.addListener("click", () => {
          window.location.href = pin.href!;
        });
      }
      markers.set(pin.id, marker);
    }

    // Drop markers for listings that left the current page.
    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.map = null;
        markers.delete(id);
      }
    }

    if (pins.length === 1) {
      map.setCenter(pins[0].coordinates);
      map.setZoom(zoom);
    } else if (pins.length > 1) {
      const bounds = new google.maps.LatLngBounds();
      pins.forEach((pin) => bounds.extend(pin.coordinates));
      map.fitBounds(bounds, BOUNDS_PADDING);
    }
    // `activeId` is deliberately absent: restyling on hover is the next
    // effect's job, and rebuilding markers here would flicker the whole map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, signature, zoom]);

  useEffect(() => {
    if (!ready) return;
    for (const pin of pins) {
      const marker = markersRef.current.get(pin.id);
      if (!marker) continue;
      const active = pin.id === activeId;
      marker.content = createPinElement(pinLabel(pin), active, pin.label);
      // Raise the hovered pin above its neighbours in dense clusters.
      marker.zIndex = active ? 10 : 1;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, activeId, signature]);

  // Tear every marker off the map on unmount; Google holds its own references
  // and they would otherwise survive a client-side navigation.
  useEffect(() => {
    const markers = markersRef.current;
    return () => {
      markers.forEach((marker) => {
        marker.map = null;
      });
      markers.clear();
      mapRef.current = null;
    };
  }, []);

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div ref={nodeRef} className="size-full" />
      {status !== "ready" && (
        <div className="absolute inset-0 animate-pulse bg-[#e8ecf3] dark:bg-[#1a2333]" />
      )}
    </div>
  );
}
