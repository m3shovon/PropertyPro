/**
 * PropertyPro - Individual Tenant API Routes
 * CRUD operations for individual tenants
 */

import { NextRequest } from "next/server";
import { Lease, User } from "@/models";
import { LeaseStatus, UserRole } from "@/types";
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
import { validateSchema } from "@/lib/validations";
import { z } from "zod";
import { deleteStoredFileByUrl } from "@/lib/storage";
import { tenantIdentityDAL } from "@/lib/dal/tenant-identity.dal";
import { getLeaseDerivedStatusViolation } from "@/lib/tenants/status-guard";

async function getStatusViolation(tenantId: string, targetStatus: string) {
  const hasActiveLease = Boolean(
    await Lease.exists({
      tenantId,
      status: LeaseStatus.ACTIVE,
      deletedAt: null,
    })
  );
  return getLeaseDerivedStatusViolation(targetStatus, hasActiveLease);
}

// ============================================================================
// GET /api/tenants/[id] - Get a specific tenant
// ============================================================================

export const GET = withAccessAndDB({
  roles: [UserRole.TENANT],
  permissions: ["tenant_view"],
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
        return createErrorResponse("Invalid tenant ID", 400);
      }

      const tenant = await tenantIdentityDAL.getTenantView(id);
      if (!tenant) {
        return createErrorResponse("Tenant not found", 404);
      }

      // Role-based authorization
      if (
        user.isTenant &&
        String(tenant._id) !== user.id
      ) {
        return createErrorResponse(
          "You can only view your own tenant profile",
          403
        );
      }

      return createSuccessResponse(
        tenant,
        "Tenant retrieved successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/tenants/[id] - Update a specific tenant
// ============================================================================

export const PUT = withAccessAndDB({
  roles: [UserRole.TENANT],
  permissions: ["tenant_edit"],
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
        return createErrorResponse("Invalid tenant ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const currentTenant = await tenantIdentityDAL.getTenantView(id);
      const tenantUser = await User.findById(id);
      if (!currentTenant || !tenantUser) {
        return createErrorResponse("Tenant not found", 404);
      }

      // Role-based authorization
      if (
        user.isTenant &&
        tenantUser._id.toString() !== user.id
      ) {
        return createErrorResponse(
          "You can only update your own tenant profile",
          403
        );
      }

      // Create a tenant-specific update schema that handles string dates
      const tenantUpdateSchema = z.object({
        userId: z.string().optional(), // Allow userId for creation
        dateOfBirth: z
          .union([z.string(), z.date()])
          .optional()
          .transform((val) => {
            if (!val) return undefined;
            if (typeof val === "string") return new Date(val);
            return val;
          }),
        ssn: z.string().optional(),
        // Only `employer` is required, and the whole object is nullable so the
        // edit form can clear employment by sending null. Requiring startDate
        // here rejected the entire update when the picker was left empty.
        employmentInfo: z
          .object({
            employer: z.string(),
            position: z.string().optional(),
            income: z.number().optional(),
            startDate: z
              .union([z.string(), z.date()])
              .optional()
              .transform((val) => {
                if (!val) return undefined;
                if (typeof val === "string") return new Date(val);
                return val;
              }),
          })
          .nullable()
          .optional(),
        emergencyContacts: z
          .array(
            z.object({
              name: z.string(),
              relationship: z.string(),
              phone: z.string(),
              email: z.string().optional(),
            })
          )
          .optional(),
        creditScore: z.number().min(300).max(850).optional(),
        moveInDate: z
          .union([z.string(), z.date()])
          .optional()
          .transform((val) => {
            if (!val) return undefined;
            if (typeof val === "string") return new Date(val);
            return val;
          }),
        moveOutDate: z
          .union([z.string(), z.date()])
          .optional()
          .transform((val) => {
            if (!val) return undefined;
            if (typeof val === "string") return new Date(val);
            return val;
          }),
        applicationDate: z
          .union([z.string(), z.date()])
          .optional()
          .transform((val) => {
            if (!val) return undefined;
            if (typeof val === "string") return new Date(val);
            return val;
          }),
        documents: z.array(z.string()).optional(),
        notes: z.string().optional(),
        // The edit form posts `applicationNotes` (the canonical User field).
        // Without it in the schema, zod stripped the key and every notes edit
        // was silently dropped before it reached splitTenantUpdate().
        applicationNotes: z.string().optional(),
      });

      const validation = validateSchema(tenantUpdateSchema, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const updateData = validation.data;

      // Residency is lease-derived for all callers. Activate or terminate the
      // lease instead of editing move dates on either tenant collection.
      delete updateData.moveInDate;
      delete updateData.moveOutDate;
      if (user.isTenant) {
        delete updateData.creditScore;
      }

      // Update User model fields (firstName, lastName, email, phone, avatar, tenantStatus)
      const userUpdateData: Record<string, unknown> = {};

      if (body.firstName !== undefined)
        userUpdateData.firstName = body.firstName;
      if (body.lastName !== undefined) userUpdateData.lastName = body.lastName;
      if (body.email !== undefined) userUpdateData.email = body.email;
      if (body.phone !== undefined) userUpdateData.phone = body.phone;
      if (user.isTenant) delete userUpdateData.email;

      // tenantStatus must not flow into updateTenant's raw updateOne — that
      // bypasses the lease-derived guard, the transition matrix, and the
      // statusHistory audit trail. Route it through User.changeStatus instead.
      if (
        !user.isTenant &&
        body.tenantStatus !== undefined &&
        body.tenantStatus !== tenantUser.tenantStatus
      ) {
        const hasActiveLease = Boolean(
          await Lease.exists({
            tenantId: tenantUser._id,
            status: LeaseStatus.ACTIVE,
            deletedAt: null,
          })
        );
        const violation = getLeaseDerivedStatusViolation(
          String(body.tenantStatus),
          hasActiveLease
        );
        if (violation) {
          return createErrorResponse(violation, 409);
        }
        try {
          await tenantUser.changeStatus(
            String(body.tenantStatus),
            user.id,
            "Updated via tenant edit form"
          );
        } catch (statusError) {
          return createErrorResponse(
            statusError instanceof Error
              ? statusError.message
              : "Invalid status transition",
            400
          );
        }
      }

      // Handle avatar update with old avatar deletion
      if (body.avatar !== undefined) {
        // Delete old avatar from R2 if it exists and is different from the new one
        if (tenantUser.avatar && tenantUser.avatar !== body.avatar) {
          try {
            if (
              (await deleteStoredFileByUrl(tenantUser.avatar)) === "failed"
            ) {
              console.warn(
                `Failed to delete old tenant avatar from storage: ${tenantUser.avatar}`
              );
            }
          } catch (error) {
            console.error(
              `Error deleting old tenant avatar from R2: ${tenantUser.avatar}`,
              error
            );
            // Continue even if old avatar deletion fails
          }
        }
        userUpdateData.avatar = body.avatar;
      }

      const result = await tenantIdentityDAL.updateTenant(id, {
        ...updateData,
        ...userUpdateData,
      });

      return createSuccessResponse(
        result.data,
        "Tenant updated successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/tenants/[id] - Delete a specific tenant
// ============================================================================

// Removing a tenant record is its own grant, not implied by `tenant_edit`.
export const DELETE = withPermissionAndDB("tenant_delete")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid tenant ID", 400);
      }

      const tenantView = await tenantIdentityDAL.getTenantView(id);
      const tenant = await User.findById(id);
      if (!tenantView || !tenant) {
        return createErrorResponse("Tenant not found", 404);
      }

      // Check if tenant has active leases
      const activeLeases = await Lease.find({
        tenantId: id,
        status: LeaseStatus.ACTIVE,
        deletedAt: null,
      });

      if (activeLeases.length > 0) {
        return createErrorResponse(
          "Cannot delete tenant with active leases. Please terminate all leases first.",
          409
        );
      }

      // Delete tenant avatar from storage if it exists
      if (tenant.avatar) {
        try {
          if ((await deleteStoredFileByUrl(tenant.avatar)) === "failed") {
            console.warn(
              `Failed to delete tenant avatar from storage: ${tenant.avatar}`
            );
          }
        } catch (error) {
          console.error(
            `Error deleting tenant avatar from storage: ${tenant.avatar}`,
            error
          );
          // Continue even if avatar deletion fails
        }
      }

      await tenantIdentityDAL.softDeleteTenant(id);

      return createSuccessResponse({ id }, "Tenant deleted successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PATCH /api/tenants/[id] - Partial update (status change, etc.)
// ============================================================================

export const PATCH = withPermissionAndDB("tenant_edit")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid tenant ID", 400);
      }

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const tenantView = await tenantIdentityDAL.getTenantView(id);
      const tenant = await User.findById(id);
      if (!tenantView || !tenant) {
        return createErrorResponse("Tenant not found", 404);
      }

      // Handle specific patch operations
      const { action, ...data } = body;

      switch (action) {
        case "approveApplication":
          await tenant.approveApplication(
            user.id,
            data.reason || "Application approved by staff",
            data.notes
          );
          break;

        case "rejectApplication":
          {
            const violation = await getStatusViolation(id, "terminated");
            if (violation) return createErrorResponse(violation, 409);
          }
          await tenant.rejectApplication(
            user.id,
            data.reason || "Application rejected by staff",
            data.notes
          );
          break;

        case "changeStatus":
          if (!data.newStatus) {
            return createErrorResponse("New status is required", 400);
          }
          {
            const violation = await getStatusViolation(id, data.newStatus);
            if (violation) return createErrorResponse(violation, 409);
          }
          await tenant.changeStatus(
            data.newStatus,
            user.id,
            data.reason,
            data.notes
          );
          break;

        case "moveIn":
          if (!data.leaseId) {
            return createErrorResponse("Active lease ID is required", 400);
          }
          const activeLease = await Lease.findOne({
            _id: data.leaseId,
            tenantId: id,
            status: LeaseStatus.ACTIVE,
            deletedAt: null,
          });
          if (!activeLease) {
            return createErrorResponse(
              "Move-in is lease-derived; activate the tenant's lease first",
              409
            );
          }
          await tenantIdentityDAL.recordLeaseActivated(activeLease);
          break;

        case "moveOut":
          return createErrorResponse(
            "Move-out is lease-derived; terminate or expire the active lease",
            409
          );

        case "updateCreditScore":
          if (
            !data.creditScore ||
            data.creditScore < 300 ||
            data.creditScore > 850
          ) {
            return createErrorResponse(
              "Valid credit score (300-850) is required",
              400
            );
          }
          await tenantIdentityDAL.updateTenant(id, {
            creditScore: data.creditScore,
          });
          break;

        case "updateScreeningScore":
          if (
            data.screeningScore !== undefined &&
            (data.screeningScore < 0 || data.screeningScore > 100)
          ) {
            return createErrorResponse(
              "Valid screening score (0-100) is required",
              400
            );
          }
          tenant.screeningScore = data.screeningScore;
          await tenant.save();
          break;

        case "addDocument":
          if (!data.document) {
            return createErrorResponse("Document URL is required", 400);
          }
          await tenantIdentityDAL.addProfileDocument(id, data.document);
          break;

        case "removeDocument":
          if (!data.document) {
            return createErrorResponse("Document URL is required", 400);
          }
          await tenantIdentityDAL.removeProfileDocument(id, data.document);
          break;

        case "addEmergencyContact":
          if (!data.contact) {
            return createErrorResponse("Emergency contact is required", 400);
          }
          await tenantIdentityDAL.addEmergencyContact(id, data.contact);
          break;

        case "removeEmergencyContact":
          if (data.contactIndex === undefined) {
            return createErrorResponse("Contact index is required", 400);
          }
          await tenantIdentityDAL.removeEmergencyContact(
            id,
            data.contactIndex
          );
          break;

        case "updateEmployment":
          if (!data.employmentInfo) {
            return createErrorResponse(
              "Employment information is required",
              400
            );
          }
          await tenantIdentityDAL.updateTenant(id, {
            employmentInfo: data.employmentInfo,
          });
          break;

        case "updateApplicationNotes":
          tenant.applicationNotes = data.notes || "";
          await tenant.save();
          break;

        case "verifyEmergencyContact":
          tenant.emergencyContactVerified = data.verified === true;
          await tenant.save();
          break;

        case "updatePreferredContact":
          if (!["email", "phone", "text", "app"].includes(data.method)) {
            return createErrorResponse("Invalid contact method", 400);
          }
          tenant.preferredContactMethod = data.method;
          await tenant.save();
          break;

        case "startReview":
          await tenant.changeStatus(
            "under_review",
            user.id,
            data.reason || "Application review started",
            data.notes
          );
          break;

        case "activateTenant":
          await tenant.changeStatus(
            "active",
            user.id,
            data.reason || "Tenant activated",
            data.notes
          );
          break;

        case "deactivateTenant":
          await tenant.changeStatus(
            "inactive",
            user.id,
            data.reason || "Tenant deactivated",
            data.notes
          );
          break;

        case "terminateTenant":
          await tenant.changeStatus(
            "terminated",
            user.id,
            data.reason || "Tenant terminated",
            data.notes
          );
          break;

        default:
          return createErrorResponse("Invalid action", 400);
      }

      const updatedTenant = await tenantIdentityDAL.getTenantView(id);

      return createSuccessResponse(
        updatedTenant,
        `Tenant ${action} completed successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
