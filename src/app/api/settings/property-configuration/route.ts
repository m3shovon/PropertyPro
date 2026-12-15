/**
 * PropertyPro - Property Configuration Settings API
 *
 * Admin endpoints for the configurable property/unit vocabulary: offered
 * property types, unit types, the amenity quick-pick catalog, and new-unit
 * defaults. Stored on the SystemSettingsNew singleton
 * (`propertyConfiguration`) and consumed everywhere through
 * getPropertyConfig() / resolvePropertyConfiguration().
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
  propertyConfigurationSchema,
  validateSchema,
} from "@/lib/validations";
import {
  resolvePropertyConfiguration,
  isEnabledType,
} from "@/lib/properties/property-config";
import {
  getPropertyConfig,
  clearPropertyConfigCache,
} from "@/lib/services/property-config.service";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";

// ============================================================================
// GET /api/settings/property-configuration - full config (incl. disabled)
// ============================================================================
export const GET = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      return createSuccessResponse({
        settings: resolvePropertyConfiguration(settings.propertyConfiguration),
      });
    } catch (error) {
      console.error("GET /api/settings/property-configuration error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/settings/property-configuration - update config
// ============================================================================
export const PUT = withPermissionAndDB("system_settings")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();

      const validation = validateSchema(propertyConfigurationSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      // Normalize through the shared resolver: recomputes builtIn flags,
      // re-appends missing built-ins, dedupes, clamps defaults, and keeps at
      // least one type of each kind enabled.
      const normalized = resolvePropertyConfiguration(validation.data);

      if (!normalized.propertyTypes.some((item) => item.enabled)) {
        return createErrorResponse(
          "At least one property type must remain enabled",
          400
        );
      }
      if (!normalized.unitTypes.some((item) => item.enabled)) {
        return createErrorResponse(
          "At least one unit type must remain enabled",
          400
        );
      }
      // Explicit rather than the resolver's silent fallback, so the admin
      // learns why their default was rejected.
      if (
        !isEnabledType(normalized.unitTypes, validation.data.unitDefaults.unitType)
      ) {
        return createErrorResponse(
          "The default unit type must be one of the enabled unit types",
          400
        );
      }

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      // Snapshot for the audit trail (no secrets in this section)
      const auditBefore = resolvePropertyConfiguration(
        settings.propertyConfiguration
      );

      settings.propertyConfiguration = normalized;
      settings.markModified("propertyConfiguration");
      settings.updatedBy = user.id as any;
      await settings.save();

      // Make the new vocabulary take effect immediately for the next request.
      clearPropertyConfigCache();

      await auditSystemSettingsChange({
        section: "property-configuration",
        user: { id: user.id, email: user.email },
        request,
        before: auditBefore as unknown as Record<string, unknown>,
        after: normalized as unknown as Record<string, unknown>,
      });

      const resolved = await getPropertyConfig(true);

      return createSuccessResponse({
        settings: resolved,
        message: "Property configuration saved successfully",
      });
    } catch (error) {
      console.error("PUT /api/settings/property-configuration error:", error);
      return handleApiError(error);
    }
  }
);
