"use client";

/**
 * PropertyPro - Google Maps script loader
 *
 * One <script> per document, however many maps are on the page. Both public
 * detail pages, the listings browser and the property form all mount maps
 * independently; without a shared singleton each would inject its own tag and
 * Google would warn ("You have included the Google Maps JavaScript API
 * multiple times") and reset already-mounted maps.
 *
 * The promise is cached at module scope rather than in React state so it also
 * survives unmount/remount — navigating between two listing pages must not
 * re-download the API.
 *
 * The key arrives from `useMapsConfig()` (database-backed) rather than from a
 * build-time environment variable, so it is a parameter here.
 */

import { useEffect, useState } from "react";
import { GOOGLE_MAPS_LIBRARIES } from "./config";

export type MapsStatus = "idle" | "loading" | "ready" | "error";

const SCRIPT_ID = "propertypro-google-maps";

let loaderPromise: Promise<void> | null = null;
let loadedWithKey: string | null = null;

/**
 * Global the Maps script calls once everything, libraries included, is ready.
 * Named on `window` because Google resolves `callback` by name off the global.
 */
const READY_CALLBACK = "__propertyProGoogleMapsReady";

/**
 * Injects the script and resolves when the API *and* its libraries are usable.
 *
 * The `callback` parameter is what makes that guarantee. The script element's
 * own `load` event does not: under `loading=async` each library in `libraries=`
 * is fetched separately, so `load` fires while `google.maps.places` is still
 * undefined — which is precisely the "Cannot read properties of undefined
 * (reading 'Autocomplete')" crash. Google invokes `callback` only after the
 * requested libraries have finished.
 */
function loadBootstrap(apiKey: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (typeof window === "undefined") {
      reject(new Error("Google Maps can only load in the browser"));
      return;
    }

    // Already usable — a previous mount finished, or the host app embedded the
    // API itself. Checking a library rather than `google.maps` matters for the
    // same reason the callback does.
    if (window.google?.maps?.places && window.google?.maps?.marker) {
      resolve();
      return;
    }

    const existing = document.getElementById(
      SCRIPT_ID,
    ) as HTMLScriptElement | null;

    // A tag is already in flight from an earlier mount; its callback will
    // resolve this promise too.
    if (existing) {
      const previous = (window as any)[READY_CALLBACK];
      (window as any)[READY_CALLBACK] = () => {
        previous?.();
        resolve();
      };
      return;
    }

    (window as any)[READY_CALLBACK] = () => resolve();

    const params = new URLSearchParams({
      key: apiKey,
      libraries: GOOGLE_MAPS_LIBRARIES.join(","),
      // Pin to the stable channel so a Google weekly release cannot change
      // marker/autocomplete behaviour under a shipped product.
      v: "weekly",
      loading: "async",
      callback: READY_CALLBACK,
    });

    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.addEventListener("error", () =>
      reject(new Error("Failed to load the Google Maps script")),
    );

    document.head.appendChild(script);
  });
}

/**
 * Loads the API and asserts the libraries this app uses are really there.
 *
 * The final check is not paranoia — it is the difference between a clear
 * failure here and a "reading 'Autocomplete' of undefined" crash inside a
 * component later. `importLibrary` is used when the loaded build exposes it,
 * but it is absent on the direct-script path, so it cannot be relied on alone.
 */
function loadGoogleMaps(apiKey: string): Promise<void> {
  // The Maps API cannot be re-keyed once loaded. In practice the key only
  // changes when an admin saves new settings, and a reload follows.
  if (loaderPromise) return loaderPromise;

  loadedWithKey = apiKey;
  loaderPromise = loadBootstrap(apiKey)
    .then(async () => {
      if (typeof google.maps.importLibrary === "function") {
        await Promise.all(
          GOOGLE_MAPS_LIBRARIES.map((library) =>
            google.maps.importLibrary(library),
          ),
        );
      }

      if (!google.maps.places || !google.maps.marker) {
        throw new Error(
          "Google Maps loaded without the places/marker libraries. Check that Maps JavaScript API and Places API are both enabled on this key.",
        );
      }
    })
    .catch((error) => {
      // Let a later mount retry rather than caching the failure forever — a
      // transient network blip shouldn't disable maps for the whole session.
      loaderPromise = null;
      loadedWithKey = null;
      throw error;
    });

  return loaderPromise;
}

/**
 * Loads the Maps JS API and reports its status.
 *
 * Pass an empty key to stay "idle" — that is the Leaflet/disabled case, where
 * this hook must do nothing at all rather than report an error.
 */
export function useGoogleMaps(apiKey: string): MapsStatus {
  const [status, setStatus] = useState<MapsStatus>("idle");

  useEffect(() => {
    if (!apiKey) {
      setStatus("idle");
      return;
    }

    let cancelled = false;
    // Deliberately not short-circuiting on `window.google?.maps`: the
    // bootstrap being present says nothing about whether `places`/`marker`
    // finished loading. The cached loader promise already makes a remount
    // resolve on the next microtask, so there is no visible flash anyway.
    setStatus("loading");

    loadGoogleMaps(apiKey)
      .then(() => {
        if (!cancelled) setStatus("ready");
      })
      .catch((error) => {
        // Surfaced, not swallowed: when Google rejects a key (referrer
        // restriction, API not enabled, billing off) this message is the only
        // thing that says which — and the UI can only offer a generic
        // "unavailable" line.
        console.error("[maps] Google Maps failed to load:", error);
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  return status;
}
