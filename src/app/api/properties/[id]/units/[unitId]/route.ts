/**
 * PropertyPro - Individual Unit API Routes
 * Handle CRUD operations for individual units
 *
 * Auth is permission-based (property_view / property_edit) like the rest of
 * the properties module, so custom roles with property permissions work.
 * Tenants hold neither permission, preserving the previous staff-only rule.
 * Response bodies stay raw (NextResponse.json) — unitService parses them
 * directly rather than through the ApiResponse envelope.
 */

import { NextRequest, NextResponse } from "next/server";
import { Property, Lease } from "@/models";
import { LeaseStatus } from "@/types";
import { deleteStoredFileByUrl } from "@/lib/storage";
import {
  AuthenticatedAccessUser,
  isValidObjectId,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { unitSchema, validateSchema } from "@/lib/validations";
import {
  evaluateUnitOccupancyPolicy,
  normalizeUnitInput,
} from "@/lib/properties/unit-input";
import { isEnabledType } from "@/lib/properties/property-config";
import { getPropertyConfig } from "@/lib/services/property-config.service";

function invalidIdResponse(id: string, unitId: string): NextResponse | null {
  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "Invalid property ID" }, { status: 400 });
  }
  if (!isValidObjectId(unitId)) {
    return NextResponse.json({ error: "Invalid unit ID" }, { status: 400 });
  }
  return null;
}

// GET /api/properties/[id]/units/[unitId] - Get a specific unit
export const GET = withPermissionAndDB("property_view")(
  async (
    _user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params }: { params: Promise<{ id: string; unitId: string }> }
  ) => {
    try {
      const { id, unitId } = await params;

      const invalidId = invalidIdResponse(id, unitId);
      if (invalidId) return invalidId;

      const property = await Property.findById(id);
      if (!property) {
        return NextResponse.json(
          { error: "Property not found" },
          { status: 404 }
        );
      }

      // Get the specific unit from embedded units array
      const unit = property.units.find(
        (u: any) => u._id.toString() === unitId
      );

      if (!unit) {
        return NextResponse.json({ error: "Unit not found" }, { status: 404 });
      }

      return NextResponse.json(unit);
    } catch (error) {
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  }
);

// PUT /api/properties/[id]/units/[unitId] - Update a specific unit
export const PUT = withPermissionAndDB("property_edit")(
  async (
    _user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string; unitId: string }> }
  ) => {
    try {
      const { id, unitId } = await params;

      const invalidId = invalidIdResponse(id, unitId);
      if (invalidId) return invalidId;

      const property = await Property.findById(id);
      if (!property) {
        return NextResponse.json(
          { error: "Property not found" },
          { status: 404 }
        );
      }

      // Find the existing unit in the embedded units array
      const unitIndex = property.units.findIndex(
        (u: any) => u._id.toString() === unitId
      );

      if (unitIndex === -1) {
        return NextResponse.json({ error: "Unit not found" }, { status: 404 });
      }

      const existingUnit = property.units[unitIndex];
      const body = await request.json();

      // Check if unit number already exists for this property (excluding current unit)
      if (body.unitNumber !== existingUnit.unitNumber) {
        const duplicateUnit = property.units.find(
          (u: any) =>
            u.unitNumber === body.unitNumber && u._id.toString() !== unitId
        );

        if (duplicateUnit) {
          return NextResponse.json(
            { error: "Unit number already exists for this property" },
            { status: 400 }
          );
        }
      }

      // Transform the update data to match the schema
      const existingUnitData =
        typeof (existingUnit as any).toObject === "function"
          ? (existingUnit as any).toObject()
          : existingUnit;
      const validation = validateSchema(
        unitSchema,
        normalizeUnitInput(body, existingUnitData)
      );
      if (!validation.success) {
        return NextResponse.json(
          { error: "Validation error", details: validation.errors },
          { status: 400 }
        );
      }
      const updateData: any = {
        ...validation.data,
        // The URL identifies the subdocument. Request bodies can never remint it.
        _id: existingUnit._id,
      };

      // A CHANGED unit type must be currently offered; keeping the stored
      // type always passes so a since-disabled type never blocks other edits.
      if (
        String(updateData.unitType).toLowerCase() !==
        String(existingUnit.unitType).toLowerCase()
      ) {
        const propertyConfig = await getPropertyConfig();
        if (!isEnabledType(propertyConfig.unitTypes, updateData.unitType)) {
          return NextResponse.json(
            {
              error: `Unit type "${updateData.unitType}" is not enabled. Enable it in Settings → Property Configuration or pick an offered type.`,
            },
            { status: 400 }
          );
        }
      }

      // Occupancy is derived from the live Lease record in BOTH directions: a
      // unit cannot be marked occupied without an active lease, and a unit with
      // an active lease cannot be flipped to available/maintenance (which would
      // wipe its lease pointers while the lease stays active — the lease must be
      // terminated first).
      const reservingLeases = await Lease.find({
        propertyId: id,
        unitId,
        status: {
          $in: [
            LeaseStatus.ACTIVE,
            LeaseStatus.PENDING,
            LeaseStatus.PENDING_SIGNATURE,
          ],
        },
        deletedAt: null,
      })
        .select("_id tenantId status")
        .lean();
      const activeLease = reservingLeases.find(
        (lease: any) => lease.status === LeaseStatus.ACTIVE
      );
      const pendingReservation = reservingLeases.find((lease: any) =>
        [LeaseStatus.PENDING, LeaseStatus.PENDING_SIGNATURE].includes(
          lease.status
        )
      );
      const policyViolation = evaluateUnitOccupancyPolicy(
        updateData.status,
        reservingLeases.map((lease: any) => lease.status)
      );

      if (policyViolation === "active_requires_occupied") {
        return NextResponse.json(
          {
            error:
              "Unit has an active lease and cannot be set to a non-occupied status. Terminate the lease first.",
          },
          { status: 409 }
        );
      } else if (activeLease) {
        updateData.currentTenantId = activeLease.tenantId;
        updateData.currentLeaseId = activeLease._id;
      } else if (policyViolation === "reservation_requires_available") {
        return NextResponse.json(
          {
            error: `Unit has a ${pendingReservation?.status ?? "pending"} lease reservation and must remain available until activation or cancellation.`,
          },
          { status: 409 }
        );
      } else if (policyViolation === "occupied_requires_active") {
        return NextResponse.json(
          {
            error: "A unit cannot be marked occupied without an active lease.",
          },
          { status: 409 }
        );
      } else {
        updateData.currentTenantId = undefined;
        updateData.currentLeaseId = undefined;
      }

      // Check if unit status is changing to trigger property synchronization
      const oldUnitStatus = existingUnit.status;
      const newUnitStatus = updateData.status;
      const statusChanged = oldUnitStatus !== newUnitStatus;

      // Update the unit in the array
      property.units[unitIndex] = updateData;
      await property.save();

      // Trigger property status synchronization if unit status changed
      let syncWarning: string | null = null;

      if (statusChanged) {
        try {
          const { propertyStatusSynchronizer } = await import(
            "@/lib/services/property-status-sync.service"
          );

          await propertyStatusSynchronizer.syncAfterUnitStatusChange(
            id,
            unitId,
            oldUnitStatus,
            newUnitStatus,
            {
              triggeredBy: `unit-api-update:${unitId}`,
              logChanges: true,
            }
          );
        } catch (syncError) {
          const baseWarning =
            "Unit updated but status synchronization could not be verified";
          syncWarning =
            syncError instanceof Error && syncError.message
              ? `${baseWarning}: ${syncError.message}`
              : baseWarning;
        }
      }

      const responsePayload = NextResponse.json(property.units[unitIndex]);
      if (syncWarning) {
        responsePayload.headers.set("x-propertypro-warning", syncWarning);
      }

      return responsePayload;
    } catch (error) {
      if (error instanceof Error && error.name === "VersionError") {
        return NextResponse.json(
          {
            error:
              "Property occupancy changed while the unit was being updated. Refresh and retry.",
          },
          { status: 409 }
        );
      }
      if (error instanceof Error && error.name === "ValidationError") {
        return NextResponse.json(
          {
            error: "Validation error",
            details: (error as Error & { errors?: unknown }).errors,
          },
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

// DELETE /api/properties/[id]/units/[unitId] - Delete a specific unit
export const DELETE = withPermissionAndDB("property_edit")(
  async (
    _user: AuthenticatedAccessUser,
    _request: NextRequest,
    { params }: { params: Promise<{ id: string; unitId: string }> }
  ) => {
    try {
      const { id, unitId } = await params;

      const invalidId = invalidIdResponse(id, unitId);
      if (invalidId) return invalidId;

      const property = await Property.findById(id);
      if (!property) {
        return NextResponse.json(
          { error: "Property not found" },
          { status: 404 }
        );
      }

      // Find the existing unit in the embedded units array
      const unitIndex = property.units.findIndex(
        (u: any) => u._id.toString() === unitId
      );

      if (unitIndex === -1) {
        return NextResponse.json({ error: "Unit not found" }, { status: 404 });
      }

      const existingUnit = property.units[unitIndex];

      // Check the live Lease collection, not the unit's cached back-references —
      // those pointers can be stale or cleared while a lease is still active or
      // pending, and deleting the unit would orphan Lease.unitId.
      const blockingLease = await Lease.findOne({
        propertyId: id,
        unitId,
        status: {
          $in: [
            LeaseStatus.ACTIVE,
            LeaseStatus.PENDING,
            LeaseStatus.PENDING_SIGNATURE,
          ],
        },
        deletedAt: null,
      })
        .select("_id status")
        .lean();
      if (
        blockingLease ||
        existingUnit.currentTenantId ||
        existingUnit.currentLeaseId
      ) {
        return NextResponse.json(
          {
            error: blockingLease
              ? `Cannot delete unit: it has a ${blockingLease.status} lease. Terminate or cancel the lease first.`
              : "Cannot delete unit with active tenant or lease",
          },
          { status: 400 }
        );
      }

      // Snapshot image URLs now; storage cleanup runs only AFTER the database
      // delete succeeds. Deleting from storage first left the unit pointing at
      // broken image URLs whenever the save was rejected (e.g. version conflict).
      const imageUrlsToCleanup: string[] = Array.isArray(existingUnit?.images)
        ? [...existingUnit.images]
        : [];

      // Remove the unit from the embedded array
      property.units.splice(unitIndex, 1);

      // Update property metadata
      property.totalUnits = property.units.length;
      property.isMultiUnit = property.units.length > 1;

      await property.save();

      // Best-effort storage cleanup after the delete is durable
      if (imageUrlsToCleanup.length > 0) {
        const imageDeletePromises = imageUrlsToCleanup.map(
          async (imageUrl: string) => {
            try {
              // Extract object key from URL
              const outcome = await deleteStoredFileByUrl(imageUrl);
              if (outcome === "failed") {
                console.warn(
                  `Failed to delete unit image from storage: ${imageUrl}`
                );
              }
            } catch (error) {
              console.error(
                `Error deleting unit image from storage: ${imageUrl}`,
                error
              );
              // Continue even if storage deletion fails
            }
          }
        );

        await Promise.allSettled(imageDeletePromises);
      }

      // Trigger property status synchronization after unit deletion
      let syncWarning: string | null = null;

      try {
        const { propertyStatusSynchronizer } = await import(
          "@/lib/services/property-status-sync.service"
        );

        await propertyStatusSynchronizer.syncPropertyStatus(id, {
          triggeredBy: `unit-deletion:${unitId}`,
          logChanges: true,
        });
      } catch (syncError) {
        const baseWarning =
          "Unit deleted but status synchronization could not be verified";
        syncWarning =
          syncError instanceof Error && syncError.message
            ? `${baseWarning}: ${syncError.message}`
            : baseWarning;
      }

      const responsePayload = NextResponse.json({
        message: "Unit deleted successfully",
      });
      if (syncWarning) {
        responsePayload.headers.set("x-propertypro-warning", syncWarning);
      }

      return responsePayload;
    } catch (error) {
      if (error instanceof Error && error.name === "VersionError") {
        return NextResponse.json(
          {
            error:
              "Property occupancy changed while the unit was being deleted. Refresh and retry.",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: "Internal server error" },
        { status: 500 }
      );
    }
  }
);
