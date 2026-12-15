"use client";

/**
 * PropertyPro - Client-side property configuration
 *
 * Loads the resolved (enabled-only) property/unit vocabulary from
 * /api/properties/config once per session (module-level promise cache) and
 * exposes it to forms, dialogs, and filter dropdowns. Always yields a usable
 * config: until the fetch resolves — or if it fails — the built-in defaults
 * from lib/properties/property-config are served.
 */

import { useEffect, useState } from "react";
import {
  ConfigurableAmenity,
  ConfigurableTypeOption,
  PropertyUnitDefaults,
  resolvePropertyConfiguration,
} from "@/lib/properties/property-config";

export interface ClientPropertyConfig {
  /** Enabled property types only. */
  propertyTypes: ConfigurableTypeOption[];
  /** Enabled unit types only. */
  unitTypes: ConfigurableTypeOption[];
  amenities: ConfigurableAmenity[];
  unitDefaults: PropertyUnitDefaults;
  defaultCountry: string;
}

function toClientConfig(raw: any): ClientPropertyConfig {
  const resolved = resolvePropertyConfiguration(undefined);
  const fallback: ClientPropertyConfig = {
    propertyTypes: resolved.propertyTypes.filter((item) => item.enabled),
    unitTypes: resolved.unitTypes.filter((item) => item.enabled),
    amenities: resolved.amenities,
    unitDefaults: resolved.unitDefaults,
    defaultCountry: resolved.defaultCountry,
  };
  if (!raw || typeof raw !== "object") return fallback;

  return {
    propertyTypes:
      Array.isArray(raw.propertyTypes) && raw.propertyTypes.length > 0
        ? raw.propertyTypes
        : fallback.propertyTypes,
    unitTypes:
      Array.isArray(raw.unitTypes) && raw.unitTypes.length > 0
        ? raw.unitTypes
        : fallback.unitTypes,
    amenities: Array.isArray(raw.amenities)
      ? raw.amenities
      : fallback.amenities,
    unitDefaults: { ...fallback.unitDefaults, ...(raw.unitDefaults ?? {}) },
    defaultCountry: raw.defaultCountry || fallback.defaultCountry,
  };
}

export const FALLBACK_PROPERTY_CONFIG: ClientPropertyConfig =
  toClientConfig(null);

let configPromise: Promise<ClientPropertyConfig> | null = null;

export function getPropertyConfigClient(
  force = false
): Promise<ClientPropertyConfig> {
  if (force || !configPromise) {
    configPromise = fetch("/api/properties/config", {
      cache: "no-store",
      credentials: "include",
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error("Failed to load property configuration");
        }
        const json = await response.json();
        return toClientConfig(json.data ?? json);
      })
      .catch((error) => {
        // Don't pin a failed fetch — the next caller retries.
        configPromise = null;
        throw error;
      });
  }
  return configPromise;
}

/** Call after the admin saves Property Configuration settings. */
export function clearPropertyConfigClientCache(): void {
  configPromise = null;
}

export function usePropertyConfig(): {
  config: ClientPropertyConfig;
  loaded: boolean;
} {
  const [config, setConfig] = useState<ClientPropertyConfig | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPropertyConfigClient()
      .then((value) => {
        if (!cancelled) setConfig(value);
      })
      .catch(() => {
        if (!cancelled) setConfig(FALLBACK_PROPERTY_CONFIG);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { config: config ?? FALLBACK_PROPERTY_CONFIG, loaded: config !== null };
}
