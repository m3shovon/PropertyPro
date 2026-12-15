"use client";

/**
 * PropertyPro - Leaflet / OpenStreetMap rendering pane
 *
 * The default provider: no API key, no Google Cloud account, no credit card.
 * Interchangeable with `GoogleMapPane` — same props, same behaviour.
 *
 * Leaflet is imported dynamically because it touches `window` at module scope
 * and would crash server rendering otherwise.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import "leaflet/dist/leaflet.css";
import { cn } from "@/lib/utils";
import {
  BOUNDS_PADDING,
  OSM_ATTRIBUTION,
  OSM_TILE_URL,
  SINGLE_PROPERTY_ZOOM,
} from "@/lib/maps/config";
import { pinLabel, type MapPaneProps, type MapPin } from "./shared";

type Leaflet = typeof LeafletNamespace;

/**
 * Price pin as a Leaflet divIcon.
 *
 * `divIcon` rather than the default marker image on purpose: Leaflet's bundled
 * marker PNGs resolve to broken URLs under most bundlers, and the design wants
 * a price bubble anyway. Sizing is left to the content so a "$1,325+" pin is
 * not clipped the way a fixed iconSize would clip it.
 */
function priceIcon(L: Leaflet, pin: MapPin, active: boolean) {
  const classes = [
    "rounded-full border-2 px-[13px] py-[7px] text-[12.5px] font-bold tabular-nums shadow-lg whitespace-nowrap",
    active
      ? "border-[#101828] bg-white text-[#101828]"
      : "border-white bg-[#101828] text-white",
  ].join(" ");

  return L.divIcon({
    // Leaflet's own class would add a white square behind the bubble.
    className: "",
    html: `<div class="${classes}">${pinLabel(pin)}</div>`,
    iconSize: undefined,
    // Anchor at the horizontal centre so the bubble sits over its coordinate.
    iconAnchor: undefined,
  });
}

export function LeafletMapPane({
  pins,
  className,
  activeId = null,
  zoom = SINGLE_PROPERTY_ZOOM,
}: MapPaneProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletNamespace.Map | null>(null);
  const markersRef = useRef(new Map<string, LeafletNamespace.Marker>());
  const [leaflet, setLeaflet] = useState<Leaflet | null>(null);

  const signature = useMemo(
    () =>
      pins
        .map((p) => `${p.id}:${p.coordinates.lat},${p.coordinates.lng}:${p.price}`)
        .join("|"),
    [pins],
  );

  // Load the library in the browser only.
  useEffect(() => {
    let cancelled = false;
    import("leaflet").then((module) => {
      if (!cancelled) setLeaflet(module.default ?? (module as unknown as Leaflet));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // --- Map creation ---------------------------------------------------------
  useEffect(() => {
    if (!leaflet || !nodeRef.current || mapRef.current) return;

    const map = leaflet.map(nodeRef.current, {
      center: pins[0]
        ? [pins[0].coordinates.lat, pins[0].coordinates.lng]
        : [0, 0],
      zoom,
      // Match the Google pane: the page scrolls, the map does not steal it.
      scrollWheelZoom: false,
      attributionControl: true,
    });

    leaflet
      .tileLayer(OSM_TILE_URL, {
        attribution: OSM_ATTRIBUTION,
        maxZoom: 19,
      })
      .addTo(map);

    mapRef.current = map;
  }, [leaflet, zoom, pins]);

  // --- Markers --------------------------------------------------------------
  useEffect(() => {
    const L = leaflet;
    const map = mapRef.current;
    if (!L || !map) return;

    const markers = markersRef.current;
    const seen = new Set<string>();

    for (const pin of pins) {
      seen.add(pin.id);
      const position: LeafletNamespace.LatLngExpression = [
        pin.coordinates.lat,
        pin.coordinates.lng,
      ];
      const existing = markers.get(pin.id);

      if (existing) {
        existing.setLatLng(position);
        continue;
      }

      const marker = L.marker(position, {
        icon: priceIcon(L, pin, pin.id === activeId),
        title: pin.label ?? "",
      }).addTo(map);

      if (pin.href) {
        marker.on("click", () => {
          window.location.href = pin.href!;
        });
      }
      markers.set(pin.id, marker);
    }

    for (const [id, marker] of markers) {
      if (!seen.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }

    if (pins.length === 1) {
      map.setView([pins[0].coordinates.lat, pins[0].coordinates.lng], zoom);
    } else if (pins.length > 1) {
      map.fitBounds(
        L.latLngBounds(
          pins.map((p) => [p.coordinates.lat, p.coordinates.lng] as [number, number]),
        ),
        { padding: [BOUNDS_PADDING, BOUNDS_PADDING] },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaflet, signature, zoom]);

  // --- Hover styling --------------------------------------------------------
  useEffect(() => {
    const L = leaflet;
    if (!L) return;
    for (const pin of pins) {
      const marker = markersRef.current.get(pin.id);
      if (!marker) continue;
      const active = pin.id === activeId;
      marker.setIcon(priceIcon(L, pin, active));
      marker.setZIndexOffset(active ? 1000 : 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaflet, activeId, signature]);

  // Leaflet keeps DOM handlers and a resize observer alive until remove().
  useEffect(() => {
    return () => {
      markersRef.current.clear();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div ref={nodeRef} className="size-full" />
      {!leaflet && (
        <div className="absolute inset-0 animate-pulse bg-[#e8ecf3] dark:bg-[#1a2333]" />
      )}
    </div>
  );
}
