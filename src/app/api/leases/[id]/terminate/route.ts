/**
 * PropertyPro - Lease Termination API Route
 * Handle lease termination process with proper notice and documentation
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Lease } from "@/models";
import { LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withAccessAndDB,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import {
  LEASE_PATCH_ACCESS,
  canManageLeases,
  isLeaseTenantUser,
} from "@/lib/lease-access";
import { leaseLifecycleDAL } from "@/lib/dal";
import {
  getTerminationDateError,
  isLeaseTerminableStatus,
} from "@/lib/leases/lifecycle-algorithms";

// ============================================================================
// POST /api/leases/[id]/terminate - Terminate a lease
// ============================================================================

export const POST = withAccessAndDB(LEASE_PATCH_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid lease ID", 400);
      }

      const { success, data: body } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse("Invalid request body", 400);
      }

      const { terminationDate, reason, notice, moveOutInspection } = body;

      // Find the lease
      const lease = (await Lease.findOne({ _id: id, deletedAt: null })
        .populate("tenantId")
        .populate("propertyId", "name address")) as any;

      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Ending a lease releases the unit, voids future charges and closes out
      // the tenancy — a management action. PATCH ?action=terminate already
      // refuses tenants ("Tenants cannot terminate leases"); this route used to
      // accept `isLeaseTenantUser` too, which let a tenant terminate their own
      // active lease through the back door. Same operation, same policy.
      if (!canManageLeases(user)) {
        return createErrorResponse(
          user.isTenant
            ? "Tenants cannot terminate leases. Contact your property manager to end your tenancy."
            : "Access denied",
          403
        );
      }

      // A TERMINATED lease may be retried to finish a partially failed
      // standalone cascade (unit release, finance cancellation, tenant mirror).
      const retryingCascade = lease.status === LeaseStatus.TERMINATED;
      if (!retryingCascade && !isLeaseTerminableStatus(lease.status)) {
        return createErrorResponse(
          `A ${lease.status} lease cannot be terminated`,
          400
        );
      }

      // The date only has to BE a date. Backdating a move-out that already
      // happened, ending an overrun lease after its printed end date, and
      // scheduling a future end are all legitimate management decisions.
      const termDate = retryingCascade
        ? new Date(lease.terminatedDate || terminationDate)
        : new Date(terminationDate);
      const dateError = getTerminationDateError(termDate);
      if (dateError) {
        return createErrorResponse(dateError, 400);
      }

      // Validate required fields
      const effectiveReason = retryingCascade
        ? lease.terminationReason || reason
        : reason;
      if (!effectiveReason) {
        return createErrorResponse("Termination reason is required", 400);
      }

      const lifecycle = await leaseLifecycleDAL.terminateLease(id, {
        actorId: user.id,
        terminationDate: termDate,
        reason: effectiveReason,
        notice: retryingCascade ? lease.terminationNotice || notice : notice,
        notes: moveOutInspection?.schedule
          ? `Move-out inspection scheduled for ${moveOutInspection.date}`
          : undefined,
      });
      const terminatedLease = lifecycle.lease;

      // Populate the response
      await terminatedLease.populate([
        {
          path: "tenantId",
          select: "firstName lastName email",
        },
        { path: "propertyId", select: "name address type" },
      ]);

      return createSuccessResponse(
        {
          lease: terminatedLease,
          terminationDetails: {
            terminatedBy: user.id,
            terminationDate: termDate,
            reason: effectiveReason,
            notice: retryingCascade
              ? lease.terminationNotice || notice
              : notice,
            scheduled: lifecycle.scheduled,
            propertyStatusUpdated: !lifecycle.scheduled,
            maintenanceRequestsClosed: !lifecycle.scheduled,
            transactional: lifecycle.transactional,
            fallbackUsed: lifecycle.fallbackUsed,
            warnings: lifecycle.warnings,
          },
        },
        retryingCascade
          ? "Lease termination synchronized successfully"
          : lifecycle.scheduled
          ? "Lease termination scheduled successfully"
          : "Lease terminated successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// GET /api/leases/[id]/terminate - Get lease termination information
// ============================================================================

export const GET = withAccessAndDB(LEASE_PATCH_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid lease ID", 400);
      }

      // Find the lease
      const lease = (await Lease.findOne({ _id: id, deletedAt: null })
        .populate("tenantId")
        .populate("propertyId", "name address")) as any;

      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Check permissions
      const canView = canManageLeases(user) || isLeaseTenantUser(user, lease);

      if (!canView) {
        return createErrorResponse("Access denied", 403);
      }

      // Calculate termination information
      const today = new Date();
      const leaseEndDate = new Date(lease.endDate);
      const daysUntilExpiration = Math.ceil(
        (leaseEndDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
      );

      const terminationInfo = {
        leaseId: lease._id,
        status: lease.status,
        canTerminate: isLeaseTerminableStatus(lease.status),
        isExpired: daysUntilExpiration <= 0,
        daysUntilExpiration,
        requirements: {
          noticeRequired: 30, // days
          reasonRequired: true,
          moveOutInspection: true,
        },
        tenant: {
          name: `${lease.tenantId.firstName} ${lease.tenantId.lastName}`,
          email: lease.tenantId.email,
        },
        property: {
          name: lease.propertyId.name,
          address: lease.propertyId.address,
        },
        terms: {
          startDate: lease.startDate,
          endDate: lease.endDate,
          monthlyRent: lease.terms.rentAmount,
          securityDeposit: lease.terms.securityDeposit,
        },
        terminationReasons: [
          "End of lease term",
          "Early termination by tenant",
          "Lease violation",
          "Property sale",
          "Renovation required",
          "Other",
        ],
      };

      return createSuccessResponse({ terminationInfo });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
