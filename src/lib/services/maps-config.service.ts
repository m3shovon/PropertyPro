/**
 * PropertyPro - Map Configuration Resolver
 *
 * Resolves which map provider is active and, for Google, which key to use.
 * Same DB-first / env-fallback strategy as the storage and email resolvers:
 * an admin's saved choice wins; otherwise the environment variables decide, so
 * a deployment can still be configured entirely from `.env` without ever
 * opening the settings screen.
 *
 * Cached briefly so the public listing pages don't hit the database on every
 * render. Call `clearMapsConfigCache()` after saving settings so the next read
 * reflects the change immediately.
 */

import connectDB from "@/lib/mongodb";

export type MapProvider = "leaflet" | "google" | "disabled";

export interface ResolvedMapsConfig {
  provider: MapProvider;
  /** Empty unless the active provider is Google and a key was found. */
  googleApiKey: string;
  /** Where the active configuration came from. */
  source: "database" | "environment" | "default";
  /**
   * True when the active provider can actually render a map. Leaflet is always
   * usable; Google needs a key; "disabled" never is.
   */
  usable: boolean;
}

const CACHE_TTL_MS = 60 * 1000;
let cache: { value: ResolvedMapsConfig; expiresAt: number } | null = null;

function isProvider(value: unknown): value is MapProvider {
  return value === "leaflet" || value === "google" || value === "disabled";
}

/** Environment-variable configuration, used when the DB has no choice saved. */
export function getEnvMapsConfig(): ResolvedMapsConfig {
  const googleApiKey = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
  const envProvider = (process.env.MAPS_PROVIDER || "").trim().toLowerCase();

  // An explicit MAPS_PROVIDER wins. Otherwise the presence of a Google key is
  // taken as intent to use Google — that was the only way to configure maps
  // before this setting existed, and those deployments must keep working.
  const provider: MapProvider = isProvider(envProvider)
    ? envProvider
    : googleApiKey
      ? "google"
      : "leaflet";

  return {
    provider,
    googleApiKey: provider === "google" ? googleApiKey : "",
    source: "environment",
    usable: provider === "google" ? Boolean(googleApiKey) : provider === "leaflet",
  };
}

/**
 * Resolve the active map configuration (DB-first, env-fallback).
 * Pass `force` to bypass the cache.
 */
export async function getMapsConfig(force = false): Promise<ResolvedMapsConfig> {
  if (!force && cache && cache.expiresAt > Date.now()) {
    return cache.value;
  }

  let resolved: ResolvedMapsConfig;

  try {
    await connectDB();
    // Imported lazily so this module stays importable from contexts that have
    // no database (the public config route runs before connectDB elsewhere).
    const { default: SystemSettingsNew } = await import(
      "@/models/SystemSettingsNew"
    );
    const settings = await SystemSettingsNew.getSettings();
    const maps = (settings?.integrations as any)?.maps;

    if (maps && isProvider(maps.provider)) {
      const googleApiKey = String(maps.googleApiKey || "").trim();
      // Google selected but never given a key would render a broken map on the
      // public site. Fall back to Leaflet, which always works — the settings
      // screen surfaces the same warning so it is not silent.
      const provider: MapProvider =
        maps.provider === "google" && !googleApiKey ? "leaflet" : maps.provider;

      resolved = {
        provider,
        googleApiKey: provider === "google" ? googleApiKey : "",
        source: "database",
        usable: provider !== "disabled",
      };
    } else {
      resolved = getEnvMapsConfig();
    }
  } catch {
    // A database problem must not take the marketing site down; Leaflet needs
    // nothing to work, so the map still renders.
    resolved = getEnvMapsConfig();
  }

  cache = { value: resolved, expiresAt: Date.now() + CACHE_TTL_MS };
  return resolved;
}

export function clearMapsConfigCache(): void {
  cache = null;
}
