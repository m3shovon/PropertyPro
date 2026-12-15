"use client";

/**
 * PropertyPro - Map dispatcher
 *
 * Picks the pane the admin configured and renders it. Everything above this
 * component — the detail pages, the listings browser — passes the same pins
 * and never learns which provider is active.
 *
 * Both panes are imported dynamically so a visitor only downloads the one in
 * use: an install on Leaflet never ships the Google integration, and vice
 * versa.
 */

import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import { useMapsConfig } from "@/lib/maps/use-maps-config";
import type { MapPaneProps } from "./maps/shared";

export type { MapPin } from "./maps/shared";

const Placeholder = ({ className }: { className?: string }) => (
  <div className={cn("relative overflow-hidden", className)}>
    <div className="size-full animate-pulse bg-[#e8ecf3] dark:bg-[#1a2333]" />
  </div>
);

const LeafletMapPane = dynamic(
  () => import("./maps/LeafletMapPane").then((m) => m.LeafletMapPane),
  // Leaflet reaches for `window` on import; never render it on the server.
  { ssr: false, loading: () => <Placeholder /> },
);

const GoogleMapPane = dynamic(
  () => import("./maps/GoogleMapPane").then((m) => m.GoogleMapPane),
  { ssr: false, loading: () => <Placeholder /> },
);

export function PropertyMap({
  fallback,
  ...props
}: MapPaneProps & {
  /**
   * Rendered when the admin has turned maps off. Server components pass their
   * static artwork here, which is why this is a prop rather than something
   * this component decides — it cannot use next/image's server behaviour
   * itself.
   */
  fallback?: React.ReactNode;
}) {
  const config = useMapsConfig();

  // Config still in flight. Rendering a pane now would pick a provider before
  // the answer arrives and flash the wrong tiles.
  if (!config) return <Placeholder className={props.className} />;

  if (config.provider === "disabled") {
    return <>{fallback ?? <Placeholder className={props.className} />}</>;
  }

  if (config.provider === "google" && config.googleApiKey) {
    return <GoogleMapPane {...props} apiKey={config.googleApiKey} />;
  }

  // Leaflet is both the explicit choice and the safe landing place for a
  // "google" selection whose key went missing.
  return <LeafletMapPane {...props} />;
}
