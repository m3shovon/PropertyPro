/**
 * PropertyPro - Lease Signing API Route
 * Handle lease signing process with e-signature support
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Lease } from "@/models";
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
import { extractIpAddress } from "@/lib/session-tracker";
import { isLeaseSignableStatus } from "@/lib/leases/lifecycle-algorithms";

// ============================================================================
// POST /api/leases/[id]/sign - Sign a lease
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
      const signatureData = success ? body : {};

      // Find the lease
      const lease = (await Lease.findOne({ _id: id, deletedAt: null })
        .populate("tenantId")
        .populate("propertyId", "name address")) as any;

      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Check permissions
      const canSign = canManageLeases(user) || isLeaseTenantUser(user, lease);

      if (!canSign) {
        return createErrorResponse("Access denied", 403);
      }

      // Check if lease can be signed
      if (!isLeaseSignableStatus(lease.status)) {
        return createErrorResponse(
          "Lease cannot be signed in its current status",
          400
        );
      }

      // Validate signature data
      const signature = signatureData.signature ?? signatureData.signatureData;
      if (!signature) {
        return createErrorResponse("Digital signature is required", 400);
      }

      // The server/proxy is the trustworthy source of the client address; the
      // signing form must not ask users to type or spoof it.
      const ipAddress = extractIpAddress(request.headers) ?? "unknown";

      const lifecycle = await leaseLifecycleDAL.signLease(id, {
        actorId: user.id,
        signature,
        ipAddress,
      });
      const signedLease = lifecycle.lease;

      // Populate the response
      await signedLease.populate([
        {
          path: "tenantId",
          select: "firstName lastName email",
        },
        { path: "propertyId", select: "name address type" },
      ]);

      return createSuccessResponse(
        {
          lease: signedLease,
          lifecycle: {
            transactional: lifecycle.transactional,
            fallbackUsed: lifecycle.fallbackUsed,
            invoiceGeneration: lifecycle.invoiceGeneration,
            warnings: lifecycle.warnings,
          },
        },
        "Lease signed successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// GET /api/leases/[id]/sign - Get lease signing status and requirements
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

      // Prepare signing information
      const signingInfo = {
        leaseId: lease._id,
        status: lease.status,
        canSign: isLeaseSignableStatus(lease.status),
        isSigned: !!lease.signedDate,
        signedDate: lease.signedDate,
        signedBy: lease.signedBy,
        requirements: {
          digitalSignature: true,
          ipAddressTracking: true,
          tenantConsent: true,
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
      };

      return createSuccessResponse({ signingInfo });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
