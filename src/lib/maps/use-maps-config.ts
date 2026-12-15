"use client";

/**
 * PropertyPro - Client-side map configuration
 *
 * Which provider to render, resolved once per page load and shared by every
 * map on it. The value lives in the database rather than a `NEXT_PUBLIC_`
 * variable so a buyer can switch providers or paste a key from the settings
 * screen without editing `.env` and rebuilding.
 *
 * The fetch is cached at module scope, so several maps on one page — the
 * browse pane and its cards, or a detail page and its picker — cost one
 * request between them, and a client-side navigation costs none.
 */

import { useEffect, useState } from "react";
import type { MapProvider } from "@/lib/services/maps-config.service";

export interface ClientMapsConfig {
  provider: MapProvider;
  googleApiKey: string;
  usable: boolean;
}

/**
 * Leaflet needs no key and no account, so it is the safe assumption while the
 * real answer is in flight and the right answer if the request fails.
 */
const FALLBACK: ClientMapsConfig = {
  provider: "leaflet",
  googleApiKey: "",
  usable: true,
};

let configPromise: Promise<ClientMapsConfig> | null = null;

export function loadMapsConfig(): Promise<ClientMapsConfig> {
  if (configPromise) return configPromise;

  configPromise = fetch("/api/maps/config")
    .then((response) => {
      if (!response.ok) throw new Error(`Map config HTTP ${response.status}`);
      return response.json();
    })
    .then((body): ClientMapsConfig => ({
      provider: body.provider ?? FALLBACK.provider,
      googleApiKey: body.googleApiKey ?? "",
      usable: body.usable ?? false,
    }))
    .catch(() => {
      // Let a later mount retry instead of caching the failure for the whole
      // session, then fall back to the provider that always works.
      configPromise = null;
      return FALLBACK;
    });

  return configPromise;
}

/**
 * Returns null until the configuration is known. Callers should render their
 * placeholder — never a map — while it is null, so no provider is chosen
 * before the answer arrives.
 */
export function useMapsConfig(): ClientMapsConfig | null {
  const [config, setConfig] = useState<ClientMapsConfig | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMapsConfig().then((value) => {
      if (!cancelled) setConfig(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return config;
}
