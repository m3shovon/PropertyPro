/**
 * PropertyPro - Map Settings API
 *
 * Admin-only endpoints to read and update the map provider configuration:
 *   - integrations.maps.provider      -> "leaflet" | "google" | "disabled"
 *   - integrations.maps.googleApiKey  -> browser key for the Google provider
 *
 * Mirrors the storage settings route: DB-first with an environment fallback,
 * an audit entry on every change, and a resolver cache cleared on write so the
 * public site picks the change up immediately.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import SystemSettingsNew from "@/models/SystemSettingsNew";
import {
  getMapsConfig,
  getEnvMapsConfig,
  clearMapsConfigCache,
  type MapProvider,
} from "@/lib/services/maps-config.service";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";

function isProvider(value: unknown): value is MapProvider {
  return value === "leaflet" || value === "google" || value === "disabled";
}

/**
 * Shape returned to the client.
 *
 * Unlike the R2 secret, the Google key IS returned: it is a browser key that
 * the public map pages hand out to every visitor anyway, and an admin who
 * cannot see the saved key cannot tell whether the right one is in place.
 */
function serializeMapsSettings(integrations: any) {
  const maps = integrations?.maps || {};
  return {
    provider: isProvider(maps.provider) ? maps.provider : "leaflet",
    googleApiKey: maps.googleApiKey || "",
  };
}

// ============================================================================
// GET /api/settings/maps
// ============================================================================
export const GET = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const resolved = await getMapsConfig(true);
      const env = getEnvMapsConfig();

      return createSuccessResponse({
        settings: serializeMapsSettings(settings.integrations),
        active: {
          provider: resolved.provider,
          source: resolved.source,
          usable: resolved.usable,
        },
        env: {
          provider: env.provider,
          googleKeyConfigured: Boolean(env.googleApiKey),
        },
      });
    } catch (error) {
      console.error("GET /api/settings/maps error:", error);
      return handleApiError(error);
    }
  },
);

// ============================================================================
// PUT /api/settings/maps
// ============================================================================
export const PUT = withPermissionAndDB("system_settings")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();

      if (!isProvider(body.provider)) {
        return createErrorResponse(
          'Provider must be one of "leaflet", "google" or "disabled"',
          400,
        );
      }
      const provider: MapProvider = body.provider;
      const googleApiKey = String(body.googleApiKey ?? "").trim();

      // Refuse to select Google without a key rather than saving a choice that
      // silently degrades to Leaflet on the public site.
      if (provider === "google" && !googleApiKey) {
        const env = getEnvMapsConfig();
        if (!env.googleApiKey) {
          return createErrorResponse(
            "Google Maps is selected but no API key was provided. Add a key, or switch to OpenStreetMap which needs none.",
            400,
          );
        }
      }

      // Cheap shape check. Google browser keys are 39 chars starting "AIza";
      // this catches a pasted URL or a truncated copy, not a revoked key.
      if (googleApiKey && !/^[A-Za-z0-9_\-]{20,100}$/.test(googleApiKey)) {
        return createErrorResponse(
          "That does not look like a Google Maps API key. Paste the key itself, not a URL.",
          400,
        );
      }

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const auditBefore = serializeMapsSettings(settings.integrations);

      if (!settings.integrations) settings.integrations = {} as any;
      if (!settings.integrations.maps) {
        settings.integrations.maps = {} as any;
      }

      settings.integrations.maps.provider = provider;
      settings.integrations.maps.googleApiKey = googleApiKey;

      settings.markModified("integrations");
      await settings.save();

      // The public pages read through a cached resolver; without this the
      // change would not show for up to a minute.
      clearMapsConfigCache();

      const auditAfter = serializeMapsSettings(settings.integrations);
      await auditSystemSettingsChange({
        user,
        section: "integrations.maps",
        before: auditBefore,
        after: auditAfter,
      });

      const resolved = await getMapsConfig(true);

      return createSuccessResponse({
        settings: auditAfter,
        active: {
          provider: resolved.provider,
          source: resolved.source,
          usable: resolved.usable,
        },
        message: "Map settings saved",
      });
    } catch (error) {
      console.error("PUT /api/settings/maps error:", error);
      return handleApiError(error);
    }
  },
);
