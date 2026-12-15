/**
 * PropertyPro - Leases API Routes
 * CRUD operations for lease management
 */

import { NextRequest } from "next/server";
import { Application, Invoice, Lease, Property, User } from "@/models";
import { LeaseStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withAccessAndDB,
  withPermissionAndDB,
  parsePaginationParams,
  paginateQuery,
  parseRequestBody,
} from "@/lib/api-utils";
import {
  leaseSchema,
  paginationSchema,
  validateSchema,
} from "@/lib/validations";
import {
  LEASE_READ_ACCESS,
  isLeaseTenantCandidate,
} from "@/lib/lease-access";
import { leaseLifecycleDAL } from "@/lib/dal";
import { buildLeaseSearchClause } from "@/lib/leases/search";
import {
  getChangedBillingCriticalLeaseFields,
  isLeaseDeletableStatus,
  LEASE_BILLING_LOCK_INVOICE_STATUSES,
} from "@/lib/leases/lifecycle-algorithms";
import {
  deleteLeaseWithFinancialRecords,
  getLeaseDeletionBlockers,
} from "@/lib/leases/cascade-delete";
import {
  describeClashingLease,
  findClashingUnitLease,
} from "@/lib/leases/unit-availability";

// ============================================================================
// GET /api/leases - Get all leases with pagination and filtering
// ============================================================================

export const GET = withAccessAndDB(LEASE_READ_ACCESS)(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
    const { searchParams } = new URL(request.url);
    const paginationParams = parsePaginationParams(searchParams);

    // Parse lease-specific filter parameters
    const status = searchParams.get("status") || undefined;
    const propertyId = searchParams.get("propertyId") || undefined;
    const tenantId = searchParams.get("tenantId") || undefined;
    const expiring = searchParams.get("expiring") || undefined;
    const archived = searchParams.get("archived") === "true";

    // Validate pagination parameters
    const validation = validateSchema(paginationSchema, paginationParams);

    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

      const filters = validation.data;

    // Build query based on user role and filters
    let query: any = {};

    // Never include soft-deleted leases
    query.deletedAt = null;

    // Archived leases are hidden from the default list and only shown when
    // explicitly requested (so finance reports keep the records, but the
    // working list stays clean).
    query.archivedAt = archived ? { $ne: null } : null;

    // Role-based filtering for single company architecture
    if (user.isTenant) {
      // For tenant users, filter leases by their user ID directly
      query.tenantId = user.id;
    }
    // Admin and Manager can see all company leases - no filtering needed

    // Apply lease-specific filters. The tenantId param must never override a
    // tenant's own scope — otherwise any tenant could read other tenants'
    // leases by passing ?tenantId= (same guard as buildPaymentQuery).
    // The UI's "pending" filter is one bucket covering both the approval and
    // signature stages, so match either status.
    if (status) {
      query.status =
        status === LeaseStatus.PENDING
          ? { $in: [LeaseStatus.PENDING, LeaseStatus.PENDING_SIGNATURE] }
          : status;
    }
    if (propertyId) query.propertyId = propertyId;
    if (tenantId && !user.isTenant) query.tenantId = tenantId;

    // Handle expiring leases filter: active leases ending within N days.
    // Lower-bounded at today so leases already past their end date (waiting
    // on the status cron) don't count as "expiring".
    if (expiring) {
      const days = parseInt(expiring) || 30;
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + days);

      query.status = LeaseStatus.ACTIVE;
      query.endDate = { $gte: startOfToday, $lte: futureDate };
    }

    if (filters.search?.trim()) {
      query.$and = [await buildLeaseSearchClause(filters.search)];
    }

    // Execute paginated query
    const result = await paginateQuery(Lease, query, filters);

    // Populate property and tenant information
      const populatedData = (await Lease.populate(result.data as any[], [
      {
        path: "propertyId",
        select:
          "name address type bedrooms bathrooms squareFootage units isMultiUnit totalUnits",
        populate: {
          path: "ownerId",
          select: "firstName lastName email",
        },
      },
      {
        path: "tenantId",
        select:
          "firstName lastName email phone avatar dateOfBirth employmentInfo emergencyContacts creditScore backgroundCheckStatus moveInDate moveOutDate applicationDate",
      },
    ])) as any[];

    // Add unit information after database-level filtering and pagination.
    const validLeases = populatedData
      .map((lease: any) => {
        const leaseObj = lease.toObject ? lease.toObject() : lease;
        // Find the specific unit within the property's embedded units array
        if (leaseObj.propertyId?.units && leaseObj.unitId) {
          const unitData = leaseObj.propertyId.units.find(
            (u: any) => u._id?.toString() === leaseObj.unitId.toString()
          );
          if (unitData) {
            // Add unit information as a virtual property
            leaseObj.unit = unitData;
          }
        }
        // The selected unit is sufficient for every list consumer. Never send
        // the property's complete embedded unit inventory to tenant-accessible
        // lease endpoints.
        if (leaseObj.propertyId) delete leaseObj.propertyId.units;
        return leaseObj;
      });

    return createSuccessResponse(
      validLeases,
      "Leases retrieved successfully",
      result.pagination
    );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// POST /api/leases - Create a new lease
// ============================================================================

export const POST = withPermissionAndDB([
  "lease_create",
  "lease_management",
])(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      // Validate request body
      const validation = validateSchema(leaseSchema as any, body);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const leaseData = validation.data as any;

      // Verify property exists and unit is available
      const property = await Property.findById(leaseData.propertyId);
      if (!property) {
        return createErrorResponse("Property not found", 404);
      }

      // Verify the specific unit exists and is available
      const unit = property.units.find(
        (u: any) => u._id?.toString() === leaseData.unitId.toString()
      );

      if (!unit) {
        return createErrorResponse("Unit not found in this property", 404);
      }

      if (unit.status !== "available") {
        return createErrorResponse("Unit is not available for lease", 400);
      }

      // Verify tenant exists and is approved
      const tenant = await User.findById(leaseData.tenantId).select(
        "tenantStatus role"
      );
      if (!tenant || !(await isLeaseTenantCandidate(leaseData.tenantId))) {
        return createErrorResponse("Tenant not found", 404);
      }

      // Check tenant status - tenant must be approved or active to create a lease
      if (
        !tenant.tenantStatus ||
        !["approved", "active"].includes(tenant.tenantStatus)
      ) {
        return createErrorResponse(
          "Tenant must be approved before creating a lease",
          400
        );
      }

      // An application can produce exactly one lease. Without this, opening the
      // prefilled form twice from the same approved application silently
      // created two leases pointing at one applicant and one unit.
      if (leaseData.applicationId) {
        const application = await Application.findById(
          leaseData.applicationId
        ).select("_id");
        if (!application) {
          return createErrorResponse("Application not found", 404);
        }
        const alreadyLinked = await Lease.findOne({
          applicationId: leaseData.applicationId,
          deletedAt: null,
        }).select("_id leaseNumber");
        if (alreadyLinked) {
          return createErrorResponse(
            `A lease${
              alreadyLinked.leaseNumber ? ` (${alreadyLinked.leaseNumber})` : ""
            } has already been created from this application.`,
            409
          );
        }
      }

      // Check for a lease already claiming this unit over these dates. Shared
      // with the application-approval path so both routes answer the same way,
      // and it counts drafts: two drafts on one unit can never both complete.
      const clashingLease = await findClashingUnitLease({
        propertyId: leaseData.propertyId,
        unitId: leaseData.unitId,
        startDate: leaseData.startDate,
        endDate: leaseData.endDate,
      });

      if (clashingLease) {
        return createErrorResponse(
          `${describeClashingLease(
            clashingLease
          )} already covers these dates for this unit.`,
          409
        );
      }

      const requestedStatus = leaseData.status || LeaseStatus.DRAFT;
      if (
        requestedStatus !== LeaseStatus.DRAFT &&
        requestedStatus !== LeaseStatus.PENDING_SIGNATURE &&
        requestedStatus !== LeaseStatus.ACTIVE
      ) {
        return createErrorResponse(
          "New leases must start as draft, await signature, or be activated through the lifecycle service",
          400
        );
      }
      // Active creation is a two-step lifecycle operation: persist a valid
      // draft first, then let the lifecycle DAL atomically activate occupancy,
      // tenant mirrors, and invoice generation.
      const lease = new Lease({
        ...leaseData,
        status:
          requestedStatus === LeaseStatus.ACTIVE
            ? LeaseStatus.DRAFT
            : requestedStatus,
      });
      // The Lease post-save hook is the single writer of unit occupancy and the
      // Property status rollup — it marks the unit occupied when the lease is
      // ACTIVE and recomputes Property.status from the units array.
      await lease.save();

      const lifecycle =
        requestedStatus === LeaseStatus.ACTIVE
          ? await leaseLifecycleDAL.activateLease(String(lease._id), {
              actorId: user.id,
            })
          : null;
      const resultLease = lifecycle?.lease ?? lease;

      // Populate property and tenant information
      await resultLease.populate([
        {
          path: "propertyId",
          select:
            "name address type bedrooms bathrooms squareFootage units isMultiUnit totalUnits",
        },
        {
          path: "tenantId",
          select:
            "firstName lastName email phone avatar dateOfBirth employmentInfo emergencyContacts creditScore backgroundCheckStatus moveInDate moveOutDate applicationDate",
        },
      ]);

      // Add unit information to the response from the unified property-unit model
      const populatedLease = resultLease as any;
      if (populatedLease.propertyId?.units && resultLease.unitId) {
        const unitInfo = populatedLease.propertyId.units.find(
          (u: any) => u._id?.toString() === resultLease.unitId.toString()
        );
        if (unitInfo) {
          // Add unit information as a virtual property
          populatedLease.unit = unitInfo;
        }
      }

      return createSuccessResponse(
        {
          lease: resultLease,
          invoiceGeneration: lifecycle?.invoiceGeneration ?? null,
          lifecycle: lifecycle
            ? {
                transactional: lifecycle.transactional,
                fallbackUsed: lifecycle.fallbackUsed,
                warnings: lifecycle.warnings,
              }
            : null,
        },
        "Lease created successfully",
        undefined
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/leases - Bulk update leases (admin only)
// ============================================================================

export const PUT = withAccessAndDB({
  permissions: ["bulk_operations", "lease_management"],
  requireAllPermissions: true,
})(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const { leaseIds, updates } = body;

      if (!Array.isArray(leaseIds) || leaseIds.length === 0) {
        return createErrorResponse("Lease IDs array is required", 400);
      }

      if (!updates || typeof updates !== "object") {
        return createErrorResponse("Updates object is required", 400);
      }

      // Allowlist, not a blocklist. The previous form deleted seven known-bad
      // keys and passed everything else straight into lease.set(), so a caller
      // could bulk-write leaseNumber (the unique human identifier) or forge
      // signedDate/signedBy/signatureData — manufacturing evidence that a
      // tenant e-signed a lease. Anything not named here is simply not
      // bulk-editable; identity and unit fields have their own single-lease
      // routes, and signature fields belong to the signing lifecycle alone.
      const BULK_UPDATABLE_LEASE_FIELDS = [
        "status",
        "startDate",
        "endDate",
        "terms",
        "notes",
        "renewalOptions",
        "archivedAt",
        // Termination inputs consumed by the lifecycle branch below.
        "reason",
        "terminationReason",
        "terminatedDate",
        "terminationNotice",
      ] as const;

      const allowedUpdates: Record<string, unknown> = {};
      const rejectedFields: string[] = [];
      for (const [key, value] of Object.entries(updates)) {
        if ((BULK_UPDATABLE_LEASE_FIELDS as readonly string[]).includes(key)) {
          allowedUpdates[key] = value;
        } else {
          rejectedFields.push(key);
        }
      }

      if (Object.keys(allowedUpdates).length === 0) {
        return createErrorResponse(
          `No bulk-updatable fields supplied. Allowed: ${BULK_UPDATABLE_LEASE_FIELDS.join(
            ", "
          )}.`,
          400
        );
      }

      // A status change must go through the document save path: the Lease
      // pre/post-save hooks own unit occupancy, the property status rollup,
      // tenant move-in/out, and cancellation of future charges. updateMany()
      // fires none of them, so a bulk terminate used to leave units occupied,
      // tenants marked active, and future invoices still owed.
      const changesStatus = allowedUpdates?.status !== undefined;

      const leases = await Lease.find({ _id: { $in: leaseIds } });
      const matchedCount = leases?.length ?? 0;
      let modifiedCount = 0;
      const errors: string[] = [];

      const criticalChangesByLease = new Map<string, string[]>();
      for (const lease of leases ?? []) {
        const changes = getChangedBillingCriticalLeaseFields(
          lease.toObject() as unknown as Record<string, unknown>,
          allowedUpdates
        );
        if (changes.length > 0) {
          criticalChangesByLease.set(String(lease._id), changes);
        }
      }

      const criticalLeaseIds = [...criticalChangesByLease.keys()];
      const invoiceLockedLeaseIds = new Set(
        criticalLeaseIds.length > 0
          ? (
              await Invoice.distinct("leaseId", {
                leaseId: { $in: criticalLeaseIds },
                status: { $in: LEASE_BILLING_LOCK_INVOICE_STATUSES },
                deletedAt: null,
              })
            ).map(String)
          : []
      );

      for (const lease of leases ?? []) {
        try {
          const leaseId = String(lease._id);
          if (invoiceLockedLeaseIds.has(leaseId)) {
            throw new Error(
              `Cannot change billing-critical lease fields (${criticalChangesByLease
                .get(leaseId)!
                .join(", ")}) after canonical invoices have been generated. Cancel and reconcile those invoices first.`
            );
          }
          if (allowedUpdates.status === LeaseStatus.ACTIVE) {
            await leaseLifecycleDAL.activateLease(String(lease._id), {
              actorId: user.id,
            });
            modifiedCount += 1;
            continue;
          }
          if (allowedUpdates.status === LeaseStatus.TERMINATED) {
            const reason =
              (allowedUpdates.terminationReason as string | undefined) ||
              (allowedUpdates.reason as string | undefined);
            if (!reason) {
              throw new Error(
                "terminationReason is required for bulk termination"
              );
            }
            const terminatedDate = allowedUpdates.terminatedDate as
              | string
              | number
              | Date
              | undefined;
            await leaseLifecycleDAL.terminateLease(String(lease._id), {
              actorId: user.id,
              terminationDate: terminatedDate
                ? new Date(terminatedDate)
                : new Date(),
              reason,
              notice: allowedUpdates.terminationNotice as string | undefined,
            });
            modifiedCount += 1;
            continue;
          }
          if (allowedUpdates.status === LeaseStatus.EXPIRED) {
            await leaseLifecycleDAL.expireLease(String(lease._id), user.id);
            modifiedCount += 1;
            continue;
          }
          // `reason` is a termination input consumed by the branch above, not a
          // lease field — writing it here would add a stray key to the document.
          const { reason: _terminationReason, ...documentUpdates } =
            allowedUpdates;
          lease.set(documentUpdates);
          if (!lease.isModified()) continue;
          await lease.save({ validateModifiedOnly: true });
          modifiedCount += 1;
        } catch (error) {
          errors.push(
            `${lease?._id?.toString?.() ?? "unknown"}: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }

      return createSuccessResponse(
        {
          matchedCount,
          modifiedCount,
          cascaded: changesStatus,
          ...(rejectedFields.length > 0 ? { rejectedFields } : {}),
          ...(errors.length > 0 ? { errors } : {}),
        },
        `${modifiedCount} leases updated successfully${
          errors.length > 0 ? `, ${errors.length} failed` : ""
        }${
          rejectedFields.length > 0
            ? `. Ignored non-bulk-editable field(s): ${rejectedFields.join(", ")}`
            : ""
        }`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/leases - Bulk delete leases (admin only)
// ============================================================================

// Bulk deletion needs the delete grant itself plus the bulk grant — being
// allowed to delete one lease is not the same as being allowed to sweep many.
export const DELETE = withAccessAndDB({
  permissions: ["bulk_operations", "lease_delete"],
  requireAllPermissions: true,
})(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      if (!user.isAdmin) {
        return createErrorResponse(
          "Only admin-level roles can delete leases",
          403
        );
      }

      const { searchParams } = new URL(request.url);
      const leaseIds = searchParams.get("ids")?.split(",") || [];

      if (leaseIds.length === 0) {
        return createErrorResponse("Lease IDs are required", 400);
      }

      // Same rule as the single-lease route: drafts and ended leases can go,
      // live ones hold a unit reservation and must be terminated first. Block
      // the whole batch rather than silently deleting the deletable subset —
      // a partial bulk delete is impossible to reason about from the UI.
      const leases = await Lease.find({ _id: { $in: leaseIds } }).select(
        "_id status"
      );

      const undeletable = leases.filter(
        (lease) => !isLeaseDeletableStatus(lease.status)
      );
      if (undeletable.length > 0) {
        return createErrorResponse(
          `${undeletable.length} of the selected leases are still live and hold their units. Terminate them first, then delete or archive.`,
          409
        );
      }

      // Leases carrying real money — collected or still owed — are accounting
      // history and must be archived, not deleted. Checked for every lease in
      // the batch, matching the single-lease route.
      const blockedLeaseIds: string[] = [];
      for (const lease of leases) {
        const blockers = await getLeaseDeletionBlockers(lease._id);
        if (blockers.length > 0) blockedLeaseIds.push(String(lease._id));
      }
      if (blockedLeaseIds.length > 0) {
        return createErrorResponse(
          `${blockedLeaseIds.length} of the selected leases have issued, outstanding or paid invoices. Archive those instead to keep their financial records.`,
          409
        );
      }

      const deletedAt = new Date();
      const cascade = { invoices: 0, payments: 0, deposits: 0, documents: 0 };
      for (const lease of leases) {
        const swept = await deleteLeaseWithFinancialRecords(
          lease as any,
          deletedAt
        );
        cascade.invoices += swept.invoices;
        cascade.payments += swept.payments;
        cascade.deposits += swept.deposits;
        cascade.documents += swept.documents;
      }

      return createSuccessResponse(
        {
          matchedCount: leases.length,
          modifiedCount: leases.length,
          cascade,
        },
        `${leases.length} leases deleted successfully`
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
