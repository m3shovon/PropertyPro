"use client";

/**
 * PropertyPro - Draggable pin on a Leaflet map
 *
 * The correction affordance for the Nominatim search, matching what the Google
 * side gets from an AdvancedMarkerElement with `gmpDraggable`. Geocoders land
 * pins on parcel centroids and street midpoints; this is how an owner fixes
 * that without touching the address they typed.
 */

import { useEffect, useRef, useState } from "react";
import type * as LeafletNamespace from "leaflet";
import "leaflet/dist/leaflet.css";
import { OSM_ATTRIBUTION, OSM_TILE_URL } from "@/lib/maps/config";
import type { IGeoPoint } from "@/types";

type Leaflet = typeof LeafletNamespace;

/**
 * A plain CSS pin. Leaflet's default marker images resolve to broken URLs
 * under most bundlers, so every marker in this app is a divIcon.
 */
function pinIcon(L: Leaflet) {
  return L.divIcon({
    className: "",
    html: `<div style="
      width:18px;height:18px;border-radius:9999px;
      background:#2563eb;border:3px solid #fff;
      box-shadow:0 2px 6px rgba(15,23,42,.45);cursor:grab;
    "></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

export function LeafletPinPicker({
  position,
  zoom,
  onChange,
}: {
  position?: IGeoPoint;
  zoom: number;
  onChange: (next: IGeoPoint) => void;
}) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletNamespace.Map | null>(null);
  const markerRef = useRef<LeafletNamespace.Marker | null>(null);
  const [leaflet, setLeaflet] = useState<Leaflet | null>(null);

  // The parent re-renders on every keystroke; a ref keeps the drag handler
  // (bound once) from calling a stale callback.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let cancelled = false;
    import("leaflet").then((module) => {
      if (!cancelled) setLeaflet(module.default ?? (module as unknown as Leaflet));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const L = leaflet;
    if (!L || !nodeRef.current || mapRef.current || !position) return;

    const map = L.map(nodeRef.current, {
      center: [position.lat, position.lng],
      zoom,
      scrollWheelZoom: false,
    });
    L.tileLayer(OSM_TILE_URL, { attribution: OSM_ATTRIBUTION, maxZoom: 19 }).addTo(
      map,
    );

    const marker = L.marker([position.lat, position.lng], {
      icon: pinIcon(L),
      draggable: true,
    }).addTo(map);

    marker.on("dragend", () => {
      const { lat, lng } = marker.getLatLng();
      onChangeRef.current({ lat, lng });
    });

    mapRef.current = map;
    markerRef.current = marker;
  }, [leaflet, position, zoom]);

  // Picking a new address moves an already-mounted map.
  useEffect(() => {
    if (!position || !mapRef.current || !markerRef.current) return;
    markerRef.current.setLatLng([position.lat, position.lng]);
    mapRef.current.setView([position.lat, position.lng], zoom);
  }, [position, zoom]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  return (
    <div
      ref={nodeRef}
      className="h-[220px] w-full overflow-hidden rounded-xl border border-border"
    />
  );
}
