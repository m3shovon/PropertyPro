/**
 * PropertyPro - Individual Lease API Routes
 * CRUD operations for individual leases
 */

import { NextRequest } from "next/server";
import { Invoice, Lease, SecurityDeposit } from "@/models";
import { InvoiceStatus, LeaseStatus } from "@/types";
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
import {
  leaseUpdateSchema,
  validateSchema,
} from "@/lib/validations";
import {
  LEASE_PATCH_ACCESS,
  LEASE_READ_ACCESS,
  canManageLeases,
  isLeaseTenantUser,
} from "@/lib/lease-access";
import { leaseLifecycleDAL } from "@/lib/dal";
import { extractIpAddress } from "@/lib/session-tracker";
import {
  describeClashingLease,
  findClashingUnitLease,
} from "@/lib/leases/unit-availability";
import {
  areLeaseIdentityFieldsFrozen,
  getChangedBillingCriticalLeaseFields,
  getChangedLeaseIdentityFields,
  isLeaseDeletableStatus,
  isLeaseEndedStatus,
  isLeaseSignableStatus,
  isLeaseStatusTransitionAllowed,
  LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES,
} from "@/lib/leases/lifecycle-algorithms";
import { rebuildScheduledInvoicesForLease } from "@/lib/leases/billing-resync";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import {
  deleteLeaseWithFinancialRecords,
  getLeaseDeletionBlockers,
} from "@/lib/leases/cascade-delete";

// ============================================================================
// GET /api/leases/[id] - Get a specific lease
// ============================================================================

export const GET = withAccessAndDB(LEASE_READ_ACCESS)(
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
      const lease = await Lease.findOne({ _id: id, deletedAt: null })
        .populate({
          path: "propertyId",
          select:
            "name address type bedrooms bathrooms squareFootage ownerId managerId units._id units.unitNumber units.unitType units.bedrooms units.bathrooms units.squareFootage units.rentAmount units.securityDeposit units.status units.floor",
          populate: [
            { path: "ownerId", select: "firstName lastName email" },
            { path: "managerId", select: "firstName lastName email" },
          ],
        })
        .populate({
          path: "tenantId",
          select:
            "firstName lastName email phone avatar dateOfBirth employmentInfo emergencyContacts creditScore backgroundCheckStatus moveInDate moveOutDate applicationDate",
        });

      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Role-based authorization
      if (user.isTenant && !isLeaseTenantUser(user, lease)) {
        return createErrorResponse("You can only view your own leases", 403);
      }
      // Admin and manager can view all leases (single-company architecture)

      // Unit records are embedded in Property. Hydrate the lease's selected
      // unit explicitly, then remove the full units array so this detail route
      // does not expose every unit (or make the client guess from missing data).
      const leaseView = lease.toObject() as any;
      const propertyUnits = Array.isArray(leaseView.propertyId?.units)
        ? leaseView.propertyId.units
        : [];
      leaseView.unit = propertyUnits.find(
        (unit: any) => String(unit?._id) === String(leaseView.unitId)
      );
      if (leaseView.propertyId) {
        delete leaseView.propertyId.units;
      }

      return createSuccessResponse(leaseView, "Lease retrieved successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/leases/[id] - Update a specific lease
// ============================================================================

export const PUT = withPermissionAndDB(["lease_edit", "lease_management"])(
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

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Lifecycle status changes must use PATCH so activation, termination, and
      // expiry always pass through leaseLifecycleDAL. Silently accepting status
      // here would let a draft become active without the atomic unit claim or
      // invoice generation.
      if (Object.prototype.hasOwnProperty.call(body, "status")) {
        return createErrorResponse(
          "Lease status cannot be changed with PUT. Use PATCH instead.",
          400
        );
      }

      // Find the lease
      const lease = await Lease.findOne({ _id: id, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Validate update data
      const validation = validateSchema(leaseUpdateSchema as any, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const updateData = validation.data as any;
      const leaseSnapshot = lease.toObject() as unknown as Record<
        string,
        unknown
      >;

      // Which unit a lease sits on, and whose it is, are frozen once the lease
      // has claimed or reserved that unit — unit.currentLeaseId, the property
      // rollup, the tenant move-in mirror, the invoice schedule and the deposit
      // tracker all point back here. Everything else stays editable; only this
      // re-pointing needs a new lease.
      if (areLeaseIdentityFieldsFrozen(lease.status)) {
        const identityChanges = getChangedLeaseIdentityFields(
          leaseSnapshot,
          updateData
        );
        if (identityChanges.length > 0) {
          return createErrorResponse(
            `Cannot change ${identityChanges.join(", ")} on a ${
              lease.status
            } lease — the unit is already spoken for. End this lease and create a new one instead.`,
            409
          );
        }
      }

      const billingCriticalChanges = getChangedBillingCriticalLeaseFields(
        leaseSnapshot,
        updateData
      );
      if (billingCriticalChanges.length > 0) {
        // Only charges the tenant has actually seen or paid freeze the lease.
        // A forecast that has not started billing is rebuilt below instead of
        // blocking the edit, so an unpaid lease stays editable while it runs.
        //
        // Matched on money and dates rather than the stored status label: the
        // app derives an invoice's displayed status from its dates, so on an
        // install whose invoice-status cron is not running a bill the tenant is
        // already looking at can still be stored as SCHEDULED. Trusting the
        // label would unlock exactly the invoices this guard exists to protect.
        const now = new Date();
        const billedInvoiceExists = await Invoice.exists({
          leaseId: lease._id,
          deletedAt: null,
          status: { $ne: InvoiceStatus.CANCELLED },
          $or: [
            { status: { $in: LEASE_BILLING_HARD_LOCK_INVOICE_STATUSES } },
            { amountPaid: { $gt: 0 } },
            { issueDate: { $lte: now }, balanceRemaining: { $gt: 0 } },
          ],
        });
        if (billedInvoiceExists) {
          return createErrorResponse(
            `Cannot change billing-critical lease fields (${billingCriticalChanges.join(
              ", "
            )}) after invoices have been issued or paid. Cancel and reconcile those invoices first.`,
            409
          );
        }
      }

      // Dropping the deposit to zero would make the rebuild void the canonical
      // deposit invoice while leaving the SecurityDeposit tracker behind,
      // pointing at an invoice that no longer exists — and the deposit routes
      // refuse to delete a tracker, so there is no way back from the UI.
      const nextSecurityDeposit = updateData.terms?.securityDeposit;
      if (
        typeof nextSecurityDeposit === "number" &&
        nextSecurityDeposit <= 0 &&
        (lease.terms?.securityDeposit ?? 0) > 0
      ) {
        const liveDeposit = await SecurityDeposit.exists({
          leaseId: lease._id,
          deletedAt: null,
        });
        if (liveDeposit) {
          return createErrorResponse(
            "This lease has a security deposit record, so the deposit amount cannot be set to zero here. Refund or forfeit the deposit first, then edit the lease.",
            409
          );
        }
      }

      // Validate date range if both dates are provided
      if (updateData.startDate && updateData.endDate) {
        if (updateData.endDate <= updateData.startDate) {
          return createErrorResponse("End date must be after start date", 400);
        }
      }

      // Check for overlapping leases if dates are being updated
      if (updateData.startDate || updateData.endDate) {
        const startDate = updateData.startDate || lease.startDate;
        const endDate = updateData.endDate || lease.endDate;

        // Same shared rule the create routes use, so moving a lease's dates
        // onto a unit cannot land on top of a draft the create path would have
        // refused.
        const clashingLease = await findClashingUnitLease(
          {
            propertyId: updateData.propertyId || lease.propertyId,
            unitId: updateData.unitId || lease.unitId,
            startDate,
            endDate,
          },
          { excludeLeaseId: id }
        );

        if (clashingLease) {
          return createErrorResponse(
            `${describeClashingLease(
              clashingLease
            )} already covers these dates for this unit.`,
            409
          );
        }
      }

      // Update the lease. `terms` is merged rather than assigned: the update
      // schema accepts a partial terms object, and the app's own edit form only
      // renders about half of it — a plain Object.assign would drop petDeposit,
      // utilities, restrictions and every paymentConfig key the form does not
      // display, silently rewriting the lease's billing rules on every save.
      const { terms: termsUpdate, ...restUpdate } = updateData;
      Object.assign(lease, restUpdate);
      if (termsUpdate) {
        // leaseSnapshot is the pre-update lease.toObject(), so terms there is
        // already a plain object rather than a Mongoose subdocument.
        lease.set(
          "terms",
          mergeDeep(
            leaseSnapshot.terms as Record<string, unknown> | undefined,
            termsUpdate as Record<string, unknown>
          )
        );
      }

      // The save and the schedule rebuild are one edit. A live lease's
      // scheduled invoices were derived from the values that just changed, so
      // they no longer describe this lease — but a lease whose new rent saved
      // while its invoice schedule failed to rebuild is worse than either
      // change alone, so both commit together or neither does.
      const scheduleRebuild = await withOptionalTransaction(async (session) => {
        lease.$session(session ?? null);
        await lease.save({ session });

        return billingCriticalChanges.length > 0
          ? await rebuildScheduledInvoicesForLease(lease as any, session)
          : null;
      });
      lease.$session(null);

      // Populate property and tenant information
      await lease.populate([
        {
          path: "propertyId",
          select: "name address type bedrooms bathrooms squareFootage",
        },
        {
          path: "tenantId",
          select:
            "firstName lastName email phone avatar dateOfBirth employmentInfo emergencyContacts creditScore backgroundCheckStatus moveInDate moveOutDate applicationDate",
        },
      ]);

      // Say so when the billing schedule changed underneath the edit. A bare
      // "Lease updated successfully" hides the fact that a dozen invoices were
      // just rewritten — or deliberately left stale on a manually-billed lease.
      const rebuildSummary = scheduleRebuild
        ? scheduleRebuild.warnings.length > 0
          ? ` ${scheduleRebuild.warnings.join(" ")}`
          : scheduleRebuild.invoicesVoided > 0
            ? ` Rebuilt the invoice schedule: ${
                scheduleRebuild.invoicesVoided
              } outdated invoice(s) replaced with ${
                scheduleRebuild.invoicesGenerated
              }. Superseded: ${scheduleRebuild.supersededInvoiceNumbers.join(
                ", "
              )}.`
            : ""
        : "";

      return createSuccessResponse(
        { lease, scheduleRebuild },
        `Lease updated successfully.${rebuildSummary}`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/leases/[id] - Delete a specific lease
// ============================================================================

// Deleting a lease is its own grant, not something `lease_edit` implies. A
// role that can correct a lease's rent should not automatically be able to
// remove the lease and its financial trail from every report.
export const DELETE = withPermissionAndDB("lease_delete")(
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
      const lease = await Lease.findOne({ _id: id, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Drafts and ended leases can be deleted. A lease that is still live
      // (active/pending/pending_signature) holds a unit reservation, so
      // deleting it would leave that unit occupied by a lease nobody can see —
      // it has to be terminated first, which releases the unit properly.
      if (!isLeaseDeletableStatus(lease.status)) {
        return createErrorResponse(
          `Cannot delete a ${lease.status} lease because it still holds its unit. Terminate it first, then delete or archive it.`,
          409
        );
      }

      // Deleting an ended lease sweeps its financial trail with it — soft
      // deleted with provenance, so it stays recoverable. The only hard stop
      // is a payment still mid-flight at a gateway: sweeping that row would
      // lose money that has not arrived yet.
      const blockers = await getLeaseDeletionBlockers(lease._id);
      if (blockers.length > 0) {
        return createErrorResponse(
          `This lease cannot be deleted right now: ${blockers
            .map((blocker) => blocker.description)
            .join(" and ")}.`,
          409
        );
      }

      // Retire the lease and sweep the records that only exist because of it,
      // as one unit — leaving live invoices pointing at a deleted lease (or the
      // reverse) is worse than either outcome on its own.
      const cascade = await deleteLeaseWithFinancialRecords(
        lease as any,
        new Date()
      );

      return createSuccessResponse(
        { id: lease._id, cascade },
        "Lease deleted successfully"
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PATCH /api/leases/[id] - Partial update (status change, etc.)
// ============================================================================

export const PATCH = withAccessAndDB(LEASE_PATCH_ACCESS)(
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

      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Find the lease
      const lease = await Lease.findOne({ _id: id, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Role-based authorization for tenant actions
      if (user.isTenant && !isLeaseTenantUser(user, lease)) {
        return createErrorResponse("You can only modify your own leases", 403);
      }

      // Handle specific patch operations.
      //
      // These cases only mutate the lease document. Unit occupancy
      // (units.$.status / currentTenantId / currentLeaseId), the Property
      // status rollup, tenant move-in/out and charge cancellation are all
      // driven by the Lease post-save hook when lease.save() runs below. This
      // switch used to re-implement that with direct Property.updateOne calls —
      // a second, subtly different writer that the hook then had to correct.
      const { action, ...data } = body;

      switch (action) {
        case "activate":
          if (!canManageLeases(user)) {
            return createErrorResponse("Tenants cannot activate leases", 403);
          }
          return createLifecycleResponse(
            await leaseLifecycleDAL.activateLease(id, { actorId: user.id }),
            action
          );

        case "sign":
          if (!isLeaseSignableStatus(lease.status)) {
            return createErrorResponse(
              "Lease cannot be signed in its current status",
              400
            );
          }
          if (!data.signature) {
            return createErrorResponse("Digital signature is required", 400);
          }
          return createLifecycleResponse(
            await leaseLifecycleDAL.signLease(id, {
              actorId: user.id,
              signature: data.signature,
              ipAddress: extractIpAddress(request.headers) ?? "unknown",
            }),
            action
          );

        case "terminate":
          if (!canManageLeases(user)) {
            return createErrorResponse("Tenants cannot terminate leases", 403);
          }
          if (!data.reason) {
            return createErrorResponse("Termination reason is required", 400);
          }
          return createLifecycleResponse(
            await leaseLifecycleDAL.terminateLease(id, {
              actorId: user.id,
              terminationDate: data.terminationDate
                ? new Date(data.terminationDate)
                : new Date(),
              reason: data.reason,
              notice: data.notice,
            }),
            action
          );

        case "expire":
          if (!canManageLeases(user)) {
            return createErrorResponse("Tenants cannot expire leases", 403);
          }
          return createLifecycleResponse(
            await leaseLifecycleDAL.expireLease(id, user.id),
            action
          );

        case "cancelTermination":
          if (!canManageLeases(user)) {
            return createErrorResponse(
              "Tenants cannot cancel lease terminations",
              403
            );
          }
          if (
            lease.status !== LeaseStatus.ACTIVE ||
            !lease.terminatedDate
          ) {
            return createErrorResponse(
              "This lease has no scheduled termination to cancel",
              409
            );
          }
          lease.terminatedDate = undefined;
          lease.terminatedBy = undefined;
          lease.terminationReason = undefined;
          lease.terminationNotice = undefined;
          break;

        case "changeStatus":
          if (!canManageLeases(user)) {
            return createErrorResponse(
              "Tenants cannot change lease status",
              403
            );
          }

          if (
            !data.status ||
            !Object.values(LeaseStatus).includes(data.status)
          ) {
            return createErrorResponse("Valid status is required", 400);
          }

          if (!isLeaseStatusTransitionAllowed(lease.status, data.status)) {
            return createErrorResponse(
              `Invalid lease status transition from ${lease.status} to ${data.status}`,
              409
            );
          }

          if (data.status === LeaseStatus.ACTIVE) {
            return createLifecycleResponse(
              await leaseLifecycleDAL.activateLease(id, { actorId: user.id }),
              action
            );
          }
          if (data.status === LeaseStatus.TERMINATED) {
            if (!data.reason) {
              return createErrorResponse(
                "Termination reason is required",
                400
              );
            }
            return createLifecycleResponse(
              await leaseLifecycleDAL.terminateLease(id, {
                actorId: user.id,
                terminationDate: data.terminationDate
                  ? new Date(data.terminationDate)
                  : new Date(),
                reason: data.reason,
                notice: data.notice,
              }),
              action
            );
          }
          if (data.status === LeaseStatus.EXPIRED) {
            return createLifecycleResponse(
              await leaseLifecycleDAL.expireLease(id, user.id),
              action
            );
          }
          lease.status = data.status;
          break;

        case "addDocument":
        case "removeDocument":
          return createErrorResponse(
            "Use the authenticated lease document endpoints for document changes",
            400
          );

        case "updateRenewalOptions":
          if (!canManageLeases(user)) {
            return createErrorResponse(
              "Tenants cannot update renewal options",
              403
            );
          }
          if (!data.renewalOptions) {
            return createErrorResponse("Renewal options are required", 400);
          }
          lease.renewalOptions = data.renewalOptions;
          break;

        case "requestRenewal":
          // Tenant can request renewal
          if (!lease.renewalOptions?.available) {
            return createErrorResponse(
              "Renewal is not available for this lease",
              400
            );
          }
          return createErrorResponse(
            "Lease renewal requests are not enabled yet",
            501
          );

        case "archive":
          if (!canManageLeases(user)) {
            return createErrorResponse("Tenants cannot archive leases", 403);
          }
          // Only ended leases can be archived; finished records are preserved
          if (
            lease.status !== LeaseStatus.TERMINATED &&
            lease.status !== LeaseStatus.EXPIRED
          ) {
            return createErrorResponse(
              "Only terminated or expired leases can be archived",
              409
            );
          }
          lease.archivedAt = new Date();
          break;

        case "unarchive":
          if (!canManageLeases(user)) {
            return createErrorResponse("Tenants cannot restore leases", 403);
          }
          lease.archivedAt = null;
          break;

        default:
          return createErrorResponse("Invalid action", 400);
      }

      await lease.save({ validateModifiedOnly: true });

      return createSuccessResponse(
        lease,
        `Lease ${action} completed successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

/**
 * Recursively overlay `patch` onto `base`, so keys the caller did not send keep
 * their stored value. Arrays are replaced wholesale (a shorter utilities list
 * means "these are the utilities now", not "append"), and an explicit null
 * clears a field.
 */
function mergeDeep(
  base: Record<string, unknown> | undefined,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(base ?? {}) };

  for (const [key, value] of Object.entries(patch)) {
    const current = merged[key];
    const bothPlainObjects =
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date) &&
      current !== null &&
      typeof current === "object" &&
      !Array.isArray(current) &&
      !(current instanceof Date);

    merged[key] = bothPlainObjects
      ? mergeDeep(
          current as Record<string, unknown>,
          value as Record<string, unknown>
        )
      : value;
  }

  return merged;
}

function createLifecycleResponse(
  result: Awaited<ReturnType<typeof leaseLifecycleDAL.activateLease>>,
  action: string
) {
  return createSuccessResponse(
    {
      lease: result.lease,
      lifecycle: {
        transactional: result.transactional,
        fallbackUsed: result.fallbackUsed,
        scheduled: result.scheduled,
        invoiceGeneration: result.invoiceGeneration,
        warnings: result.warnings,
      },
    },
    `Lease ${action} completed successfully`
  );
}
