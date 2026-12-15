/**
 * PropertyPro - Units API Routes
 * Handle CRUD operations for property units
 */

import { NextRequest, NextResponse } from "next/server";
import { Property } from "@/models";
import { PropertyStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  isValidObjectId,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { unitSchema, validateSchema } from "@/lib/validations";
import { normalizeUnitInput } from "@/lib/properties/unit-input";
import { isEnabledType } from "@/lib/properties/property-config";
import { getPropertyConfig } from "@/lib/services/property-config.service";

// GET /api/properties/[id]/units - Get all units for a property
// Permission-based (not role-based) so custom roles with property permissions
// work; tenants hold neither permission, matching the previous staff-only rule.
export const GET = withPermissionAndDB("property_view")(
  async (
    _user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      // Await params before using its properties
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return NextResponse.json(
          { error: "Invalid property ID" },
          { status: 400 }
        );
      }

      // Verify property exists and user has access
      const property = await Property.findById(id);
      if (!property) {
        return NextResponse.json(
          { error: "Property not found" },
          { status: 404 }
        );
      }

      // Get all units from the embedded units array
      const units = property.units || [];

      return NextResponse.json(units);
    } catch (error) {
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  }
);

// POST /api/properties/[id]/units - Create a new unit
export const POST = withPermissionAndDB("property_edit")(
  async (
    _user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      // Await params before using its properties
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return NextResponse.json(
          { error: "Invalid property ID" },
          { status: 400 }
        );
      }

      // Verify property exists and user has access
      const property = await Property.findById(id);
      if (!property) {
        return NextResponse.json(
          { error: "Property not found" },
          { status: 404 }
        );
      }

      const body = await _request.json();

      const validation = validateSchema(unitSchema, {
        ...normalizeUnitInput(body),
        // New-unit occupancy can only be established by activating a lease.
        status: PropertyStatus.AVAILABLE,
      });
      if (!validation.success) {
        return NextResponse.json(
          { error: "Validation error", details: validation.errors },
          { status: 400 }
        );
      }
      const { _id: _discardedId, ...validatedUnitData } = validation.data;
      const unitData = {
        ...validatedUnitData,
        status: PropertyStatus.AVAILABLE,
      };

      // New units may only use unit types the admin currently offers.
      const propertyConfig = await getPropertyConfig();
      if (!isEnabledType(propertyConfig.unitTypes, unitData.unitType)) {
        return NextResponse.json(
          {
            error: `Unit type "${unitData.unitType}" is not enabled. Enable it in Settings → Property Configuration or pick an offered type.`,
          },
          { status: 400 }
        );
      }

      // Check if unit number already exists in the embedded units array
      const existingUnit = property.units.find(
        (unit: any) => unit.unitNumber === unitData.unitNumber
      );

      if (existingUnit) {
        return NextResponse.json(
          { error: "Unit number already exists for this property" },
          { status: 400 }
        );
      }

      // Add the unit to the embedded units array
      property.units.push(unitData as any);

      // Update property metadata
      property.totalUnits = property.units.length;
      property.isMultiUnit = property.units.length > 1;

      await property.save();

      // Get the newly added unit (last one in the array)
      const newUnit = property.units[property.units.length - 1];

      // Trigger property status synchronization after unit creation
      let syncWarning: string | null = null;

      try {
        const { propertyStatusSynchronizer } = await import(
          "@/lib/services/property-status-sync.service"
        );

        await propertyStatusSynchronizer.syncPropertyStatus(id, {
          triggeredBy: `unit-creation:${newUnit._id}`,
          logChanges: true,
        });
      } catch (syncError) {
        const baseWarning =
          "Unit created but status synchronization could not be verified";
        syncWarning =
          syncError instanceof Error && syncError.message
            ? `${baseWarning}: ${syncError.message}`
            : baseWarning;
      }

      const responsePayload = NextResponse.json(newUnit, { status: 201 });
      if (syncWarning) {
        responsePayload.headers.set("x-propertypro-warning", syncWarning);
      }

      return responsePayload;
    } catch (error: any) {
      if (error.name === "VersionError") {
        return NextResponse.json(
          { error: "Property changed while the unit was being added. Refresh and retry." },
          { status: 409 }
        );
      }
      if (error.name === "ValidationError") {
        return NextResponse.json(
          { error: "Validation error", details: error.errors },
          { status: 400 }
        );
      }

      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  }
);
