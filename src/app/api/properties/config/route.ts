/**
 * PropertyPro - Property Configuration (staff read)
 *
 * Resolved vocabulary for property/unit forms and filters: ENABLED property
 * and unit types, the amenity quick-pick catalog, and new-unit defaults.
 * Readable by anyone who can view properties (managers included) — the
 * admin-only management surface lives at /api/settings/property-configuration.
 */

export const dynamic = "force-dynamic";

import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  handleApiError,
} from "@/lib/api-utils";
import { getPropertyConfig } from "@/lib/services/property-config.service";

export const GET = withPermissionAndDB("property_view")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      const config = await getPropertyConfig();

      return createSuccessResponse({
        propertyTypes: config.propertyTypes.filter((item) => item.enabled),
        unitTypes: config.unitTypes.filter((item) => item.enabled),
        amenities: config.amenities,
        unitDefaults: config.unitDefaults,
        defaultCountry: config.defaultCountry,
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
