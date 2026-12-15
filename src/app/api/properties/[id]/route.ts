/**
 * PropertyPro - Individual Property API Routes
 * CRUD operations for individual properties
 */

export const dynamic = "force-dynamic";

import { NextRequest, after } from "next/server";
import { Application, Property, Lease } from "@/models";
import { UserRole, PropertyStatus, LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withAccessAndDB,
  withPermissionAndDB,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import { propertyUpdateSchema, validateSchema } from "@/lib/validations";
import { calculatePropertyStatusFromUnits } from "@/utils/property-status-calculator";
import mongoose from "mongoose";
import { deleteStoredFileByUrl } from "@/lib/storage";
import {
  mapPropertyUnitsPreservingIdentity,
  mergePropertyUnitsWithExisting,
} from "@/lib/properties/unit-identity";
import { isEnabledType } from "@/lib/properties/property-config";
import { getPropertyConfig } from "@/lib/services/property-config.service";
import { UNIT_CLAIMING_LEASE_STATUSES } from "@/lib/leases/unit-availability";

// ============================================================================
// GET /api/properties/[id] - Get a specific property
// ============================================================================

export const GET = withAccessAndDB({
  roles: [UserRole.TENANT],
  permissions: ["property_view"],
  match: "any",
})(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid property ID", 400);
      }

      // Find the property
      const property = await Property.findById(id)
        .populate("ownerId", "firstName lastName email")
        .populate("managerId", "firstName lastName email");

      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      // Tenants can only view properties they hold (or held) a lease on.
      if (user.isTenant) {
        const hasLease = await Lease.exists({
          propertyId: property._id,
          tenantId: user.id,
          deletedAt: null,
        });
        if (!hasLease) {
          return createErrorResponse(
            "You can only view properties you are associated with",
            403
          );
        }
      }
      // Admin and Manager can view all company properties

      // Convert to plain object to ensure proper JSON serialization
      const propertyObject = property.toObject ? property.toObject() : property;

      // Tenants must not see other tenants' occupancy references.
      if (user.isTenant && Array.isArray(propertyObject.units)) {
        propertyObject.units = propertyObject.units.map((unit: any) => {
          const isOwnUnit = unit?.currentTenantId?.toString?.() === user.id;
          if (isOwnUnit) return unit;
          return {
            ...unit,
            currentTenantId: undefined,
            currentLeaseId: undefined,
          };
        });
      }

      // Derive property status from unit statuses whenever embedded units exist
      if (
        Array.isArray(propertyObject.units) &&
        propertyObject.units.length > 0
      ) {
        const unitStatuses = propertyObject.units
          .map((unit: any) => unit?.status)
          .filter((status: any): status is PropertyStatus =>
            Object.values(PropertyStatus).includes(status)
          );

        if (unitStatuses.length > 0) {
          propertyObject.status =
            calculatePropertyStatusFromUnits(unitStatuses);
        }
      }

      // Units are already embedded in the property document
      // No need to fetch separately - they're in propertyObject.units

      return createSuccessResponse(
        propertyObject,
        "Property retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/properties/[id] - Update a specific property
// ============================================================================

export const PUT = withPermissionAndDB("property_edit")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid property ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Find the property
      const property = await Property.findById(id);
      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      // Role-based authorization
      // Managers can update all properties (single company architecture)
      // Only admins can change ownership and manager assignments

      // Merge partial incoming units over their existing counterparts BEFORE
      // validation. The edit form submits only summary fields per unit, and
      // validating that sparse payload directly re-defaults every omitted
      // detail field (features, appliances, parking, utilities, notes,
      // attachments, dates) — wiping them on every property save. Identity and
      // occupancy preservation still happen after validation below.
      if (Array.isArray((body as any)?.units)) {
        (body as any).units = mergePropertyUnitsWithExisting(
          (body as any).units,
          (property.units as any[]) ?? []
        );
      }

      // Validate update data (partial schema)
      const validation = validateSchema(propertyUpdateSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const updateData = validation.data;

      // Prevent certain fields from being updated by non-admins
      if (!user.isAdmin) {
        delete updateData.ownerId;
        if (user.isManager) {
          delete updateData.managerId;
        }
      }

      // Handle units in unified architecture
      const { units, status: requestedStatus, ...propertyUpdateData } =
        updateData;

      if (requestedStatus !== undefined && !Array.isArray(units)) {
        return createErrorResponse(
          "Property status is derived from unit statuses and cannot be updated directly",
          409
        );
      }

      // CHANGED types must be currently offered (admin-configurable). An
      // unchanged stored value always passes so legacy/disabled types never
      // block unrelated edits.
      const propertyConfig = await getPropertyConfig();
      if (
        propertyUpdateData.type !== undefined &&
        String(propertyUpdateData.type).toLowerCase() !==
          String(property.type).toLowerCase() &&
        !isEnabledType(propertyConfig.propertyTypes, propertyUpdateData.type)
      ) {
        return createErrorResponse(
          `Property type "${propertyUpdateData.type}" is not enabled. Enable it in Settings → Property Configuration or pick an offered type.`,
          400
        );
      }

      // Update the property data
      Object.assign(property, propertyUpdateData);

      // Update units if provided (unified architecture). Preserve existing
      // embedded unit _ids so lease/invoice/payment references (which point at
      // unit._id) are not orphaned when the array is rewritten. Match incoming
      // units to existing ones by _id first, then by unitNumber; only genuinely
      // new units receive a fresh _id.
      if (units && Array.isArray(units)) {
        const existingUnits: any[] = property.units || [];

        // New units and changed unit types must use an offered type; a unit
        // keeping its stored type passes even if that type is now disabled.
        const existingUnitById = new Map(
          existingUnits.map((unit: any) => [String(unit._id), unit])
        );
        const disallowedUnit = (units as any[]).find((unit: any) => {
          const existing = unit?._id
            ? existingUnitById.get(String(unit._id))
            : undefined;
          if (
            existing &&
            String(existing.unitType).toLowerCase() ===
              String(unit?.unitType).toLowerCase()
          ) {
            return false;
          }
          return !isEnabledType(propertyConfig.unitTypes, unit?.unitType);
        });
        if (disallowedUnit) {
          return createErrorResponse(
            `Unit type "${disallowedUnit.unitType}" is not enabled. Enable it in Settings → Property Configuration or pick an offered type.`,
            400
          );
        }

        const { mappedUnits, preservedIds } =
          mapPropertyUnitsPreservingIdentity(units as any[], existingUnits);

        const derivedStatus = calculatePropertyStatusFromUnits(
          mappedUnits.map((unit: any) => unit?.status)
        );
        if (
          requestedStatus !== undefined &&
          requestedStatus !== derivedStatus
        ) {
          return createErrorResponse(
            `Property status must be ${derivedStatus} for the submitted unit statuses`,
            409
          );
        }

        // Guard: refuse to drop a unit any lease still points at. Removing such
        // a unit from the array orphans that lease's unitId (the root cause of
        // the unit-id drift the reconcile script has to repair).
        //
        // Drafts count. A draft is not a reservation — it leaves the unit on
        // the market — but its unitId is just as much a dangling pointer once
        // the unit is gone, and there is no way back: the Lease model's unitId
        // validator only re-runs when unitId or propertyId is modified, so the
        // orphan saves happily forever while activation refuses it with "Unit
        // not found in this property". A draft is cheap to delete, so blocking
        // here and naming the count is the recoverable direction.
        const attachedLeases = await Lease.find({
          propertyId: property._id,
          status: { $in: [...UNIT_CLAIMING_LEASE_STATUSES] },
          deletedAt: null,
        })
          .select("unitId status")
          .lean();
        const dropped = attachedLeases.filter(
          (l: any) => l.unitId && !preservedIds.has(String(l.unitId))
        );
        if (dropped.length > 0) {
          const draftCount = dropped.filter(
            (l: any) => l.status === LeaseStatus.DRAFT
          ).length;
          const liveCount = dropped.length - draftCount;
          const parts = [
            liveCount > 0 &&
              `${liveCount} with an active, pending, or pending-signature lease — terminate or reassign those first`,
            draftCount > 0 &&
              `${draftCount} with a draft lease — delete the draft first`,
          ].filter(Boolean);
          return createErrorResponse(
            `Cannot remove ${dropped.length} unit(s): ${parts.join("; ")}.`,
            409
          );
        }

        property.units = mappedUnits as any;

        // Auto-calculate multi-unit status
        property.isMultiUnit = units.length > 1;
        property.totalUnits = units.length;
      }

      await property.save();

      // Populate owner and manager information
      await property.populate([
        { path: "ownerId", select: "firstName lastName email" },
        { path: "managerId", select: "firstName lastName email" },
      ]);

      return createSuccessResponse(property, "Property updated successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/properties/[id] - Delete a specific property
// ============================================================================

export const DELETE = withPermissionAndDB("property_delete")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid property ID", 400);
      }

      // Find the property (bypass soft-delete query middleware)
      const rawProperty = await Property.collection.findOne({
        _id: new mongoose.Types.ObjectId(id),
      });
      if (!rawProperty) {
        return createErrorResponse("Property not found", 404);
      }
      // If already soft-deleted, return appropriate error
      if (rawProperty.deletedAt) {
        return createErrorResponse("Property has already been deleted", 410);
      }

      // A property cannot disappear while a lease owns or reserves one of its
      // units. Deletion must not silently cancel pending signature workflows.
      const Lease = require("@/models/Lease").default;
      const reservingLease = await Lease.findOne({
        propertyId: id,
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

      if (reservingLease) {
        return createErrorResponse(
          `Cannot delete property with a ${reservingLease.status} lease. Terminate or cancel all reserving leases first.`,
          409
        );
      }

      // Soft-delete the property and cascade to its dependent records so that
      // no leases/invoices/payments are left pointing at a removed property.
      // Finance is preserved (recoverable) instead of being orphaned by a hard
      // delete. `deletedAt: null` matches both null and missing fields. Images
      // are intentionally kept in storage so an archived property can be
      // restored intact.
      const now = new Date();
      const propObjectId = new mongoose.Types.ObjectId(id);

      const Invoice = require("@/models/Invoice").default;
      const Payment = require("@/models/Payment").default;
      const Expense = require("@/models/Expense").default;
      const SecurityDeposit = require("@/models/SecurityDeposit").default;
      const DocumentModel = require("@/models/Document").default;
      const MaintenanceRequest = require("@/models/MaintenanceRequest").default;
      const Inspection = require("@/models/Inspection").default;

      // Applications go first, and through the service rather than a sweep.
      // Someone is waiting on an answer for a home that is about to stop
      // existing, and silently soft-deleting their application would leave them
      // waiting forever — they get the decline and the email, same as when a
      // home is let to someone else. Non-fatal: a mail failure must not strand
      // a half-deleted property.
      let applicationsClosed = 0;
      try {
        const { closeOpenApplications } = await import(
          "@/lib/services/rental-application.service"
        );
        const closure = await closeOpenApplications({
          propertyId: propObjectId,
          actorId: user.id,
          reason: "This home is no longer available to rent.",
          // The rejections must land before the sweep below hides the rows;
          // the emails must not, because the mail transport has no timeout and
          // a hung handshake would leave the property half-deleted.
          deferNotifications: true,
        });
        applicationsClosed = closure.closed;
        after(closure.notify);
      } catch (error) {
        console.error(
          `Failed to close applications for deleted property ${id}:`,
          error
        );
      }

      await Promise.all([
        Lease.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        Invoice.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        Payment.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        Expense.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        SecurityDeposit.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        // Swept for the same reason as the finance records: left behind they
        // are rows in the documents list, the maintenance queue and the
        // inspection calendar whose property no longer resolves. Soft-deleted
        // like everything else, so restoring the property brings them back.
        DocumentModel.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        MaintenanceRequest.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        Inspection.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
        // The applications the closure above already rejected still point at a
        // property nobody can open, so they are retired too — after being told,
        // never instead of it.
        Application.updateMany(
          { propertyId: propObjectId, deletedAt: null },
          { $set: { deletedAt: now } }
        ),
      ]);

      await Property.updateOne(
        { _id: propObjectId },
        { $set: { deletedAt: now } }
      );

      return createSuccessResponse(
        { id, applicationsClosed },
        applicationsClosed > 0
          ? `Property deleted. ${applicationsClosed} open application(s) were declined and the applicants notified.`
          : "Property deleted"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PATCH /api/properties/[id] - Partial update (status change, etc.)
// ============================================================================

export const PATCH = withPermissionAndDB("property_edit")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid property ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Find the property
      const property = await Property.findById(id);
      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      // Role-based authorization
      // Managers can update all properties (single company architecture)
      // Only admins can change ownership and manager assignments

      // Handle specific patch operations
      const { action, ...data } = body;

      // Storage cleanup targets are collected here and deleted only AFTER the
      // database save succeeds; deleting first left live documents pointing at
      // missing objects whenever the save was rejected.
      let imagesToCleanup: string[] = [];

      switch (action) {
        case "updateStatus":
          if (!data.status) {
            return createErrorResponse("Status is required", 400);
          }
          return createErrorResponse(
            "Property status is derived from unit and lease lifecycle state. Update the relevant unit or lease instead.",
            409
          );

        case "addImages":
          if (!Array.isArray(data.images)) {
            return createErrorResponse("Images array is required", 400);
          }
          property.images.push(...data.images);
          break;

        case "removeImages":
          if (!Array.isArray(data.images)) {
            return createErrorResponse("Images array is required", 400);
          }

          // Remove from the document now; storage cleanup happens after save
          imagesToCleanup = data.images;
          property.images = property.images.filter(
            (img) => !data.images.includes(img)
          );
          break;

        case "addAmenities":
          if (!Array.isArray(data.amenities)) {
            return createErrorResponse("Amenities array is required", 400);
          }
          property.amenities.push(...data.amenities);
          break;

        case "removeAmenities":
          if (!Array.isArray(data.amenityNames)) {
            return createErrorResponse("Amenity names array is required", 400);
          }
          property.amenities = property.amenities.filter(
            (amenity) => !data.amenityNames.includes(amenity.name)
          );
          break;

        default:
          return createErrorResponse("Invalid action", 400);
      }

      await property.save();

      // Best-effort storage cleanup once the database change is durable
      if (imagesToCleanup.length > 0) {
        const deletePromises = imagesToCleanup.map(async (imageUrl: string) => {
          try {
            // Extract object key from URL
            const outcome = await deleteStoredFileByUrl(imageUrl);
            if (outcome === "failed") {
              console.warn(`Failed to delete image from storage: ${imageUrl}`);
            }
          } catch (error) {
            console.error(
              `Error deleting image from storage: ${imageUrl}`,
              error
            );
            // Continue even if storage deletion fails
          }
        });

        await Promise.allSettled(deletePromises);
      }

      return createSuccessResponse(
        property,
        `Property ${action} completed successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
