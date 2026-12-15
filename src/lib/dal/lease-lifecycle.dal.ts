import { ClientSession, Types } from "mongoose";
import {
  Invoice,
  Lease,
  MaintenanceRequest,
  Property,
} from "@/models";
import {
  InvoiceStatus,
  LeaseStatus,
  MaintenanceStatus,
  PropertyStatus,
} from "@/types";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import {
  autoInvoiceGenerationService,
  GenerationResult,
} from "@/lib/services/auto-invoice-generation.service";
import {
  calculatePropertyStatusFromUnits,
  getTerminationDateError,
  isFutureCalendarDate,
  isLeaseSignableStatus,
  isLeaseTerminableStatus,
  isPastCalendarDate,
  UNIT_RESERVING_LEASE_STATUSES,
} from "@/lib/leases/lifecycle-algorithms";
import { withUnitLifecycleLock } from "@/lib/leases/unit-lifecycle-lock";

export interface LeaseLifecycleResult {
  lease: InstanceType<typeof Lease>;
  transactional: boolean;
  fallbackUsed: boolean;
  scheduled: boolean;
  invoiceGeneration?: GenerationResult;
  warnings: string[];
}

export interface ActivateLeaseInput {
  actorId?: string;
  signature?: string;
  ipAddress?: string;
  /** Internal intent marker: activation alone must never fabricate signing. */
  recordSignature?: boolean;
}

export interface TerminateLeaseInput {
  actorId?: string;
  terminationDate: Date;
  reason: string;
  notice?: string;
  notes?: string;
  forceEffective?: boolean;
}

type LeaseSnapshot = {
  status: LeaseStatus;
  signedDate?: Date;
  signedBy?: Types.ObjectId;
  signatureData?: string;
  signatureIpAddress?: string;
};

type UnitSnapshot = {
  propertyStatus: PropertyStatus;
  unitStatus: PropertyStatus;
  currentTenantId?: Types.ObjectId;
  currentLeaseId?: Types.ObjectId;
  occupiedPropertyStatus: PropertyStatus;
};

function asObjectId(value: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return new Types.ObjectId(value);
}

function sameId(left: unknown, right: unknown): boolean {
  return Boolean(left && right && String(left) === String(right));
}

function setOrUnset(
  set: Record<string, unknown>,
  unset: Record<string, 1>,
  key: string,
  value: unknown
): void {
  if (value === undefined || value === null) {
    unset[key] = 1;
  } else {
    set[key] = value;
  }
}

export class LeaseLifecycleDAL {
  /** leaseId → when its in-flight operation started. */
  private operationsInProgress = new Map<string, number>();

  async activateLease(
    leaseId: string,
    input: ActivateLeaseInput = {}
  ): Promise<LeaseLifecycleResult> {
    return this.withProcessLeaseGuard(leaseId, async () => {
      const leaseRef = await this.getLease(leaseId);
      return withUnitLifecycleLock(
        leaseRef.propertyId,
        leaseRef.unitId,
        async () => {
          let fallbackUsed = false;
          const result = await withOptionalTransaction(
            (session) => this.activateInSession(leaseId, input, session),
            {
              onFallback: () => {
                fallbackUsed = true;
              },
            }
          );
          result.lease.$session(null);
          if (
            result.lease.terms?.paymentConfig?.autoEmailInvoices &&
            result.invoiceGeneration?.invoiceIds?.length
          ) {
            try {
              const delivery =
                await autoInvoiceGenerationService.emailInvoicesForLease(
                  String(result.lease._id),
                  result.invoiceGeneration.invoiceIds
                );
              result.invoiceGeneration.emailsSent += delivery.sent;
              if (delivery.failures.length > 0) {
                result.warnings.push(...delivery.failures);
              }
            } catch (error) {
              result.warnings.push(
                `Invoice delivery failed after activation: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            }
          }
          // The unit is now committed — ACTIVE, or PENDING for a future start
          // date, both of which reserve it. Whoever else was still queued for
          // this home cannot have it, and leaving their applications open left
          // them waiting on an answer that was never coming.
          //
          // After the transaction, like the invoice emails above: closing the
          // runners-up is a consequence of activation, not a condition of it,
          // and imported lazily because models/Lease pulls this DAL in.
          try {
            const { closeCompetingApplications } = await import(
              "@/lib/services/rental-application.service"
            );
            const closed = await closeCompetingApplications({
              propertyId: result.lease.propertyId,
              unitId: result.lease.unitId,
              keepApplicationId: result.lease.applicationId,
              actorId: input.actorId,
            });
            if (closed.closed > 0) {
              result.warnings.push(
                `${closed.closed} other application(s) for this unit were declined because it is now leased`
              );
            }
          } catch (error) {
            result.warnings.push(
              `Could not close competing applications for this unit: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }

          result.fallbackUsed = fallbackUsed;
          if (fallbackUsed) {
            result.warnings.push(
              "Transactions unavailable; activation used the compensated standalone fallback"
            );
          }
          return result;
        }
      );
    });
  }

  async signLease(
    leaseId: string,
    input: Required<Pick<ActivateLeaseInput, "actorId" | "signature">> & {
      ipAddress?: string;
    }
  ): Promise<LeaseLifecycleResult> {
    return this.activateLease(leaseId, { ...input, recordSignature: true });
  }

  async terminateLease(
    leaseId: string,
    input: TerminateLeaseInput
  ): Promise<LeaseLifecycleResult> {
    return this.withProcessLeaseGuard(leaseId, async () => {
      let fallbackUsed = false;
      let result: LeaseLifecycleResult;
      try {
        result = await withOptionalTransaction(
          (session) => this.terminateInSession(leaseId, input, session),
          {
            onFallback: () => {
              fallbackUsed = true;
            },
          }
        );
      } catch (error) {
        if (!fallbackUsed) throw error;
        result = await this.recoverStandaloneEndedLease(
          leaseId,
          LeaseStatus.TERMINATED,
          error
        );
      }
      result.lease.$session(null);
      result.fallbackUsed = fallbackUsed;
      if (fallbackUsed) {
        result.warnings.push(
          "Transactions unavailable; termination used the recoverable standalone fallback"
        );
      }
      return result;
    });
  }

  async expireLease(
    leaseId: string,
    actorId = "system"
  ): Promise<LeaseLifecycleResult> {
    return this.withProcessLeaseGuard(leaseId, async () => {
      let fallbackUsed = false;
      let result: LeaseLifecycleResult;
      try {
        result = await withOptionalTransaction(
          async (session) => {
            const lease = await this.getLease(leaseId, session);
            if (lease.status === LeaseStatus.EXPIRED) {
              await this.reconcileEndedLease(lease, session);
              return this.result(lease, session, false);
            }
            if (lease.status !== LeaseStatus.ACTIVE) {
              throw new Error("Only active leases can expire");
            }
            if (!isPastCalendarDate(lease.endDate)) {
              throw new Error(
                "A lease can expire only after its final calendar day. Use termination for an early end."
              );
            }
            lease.$session(session ?? null);
            lease.status = LeaseStatus.EXPIRED;
            await lease.save({ session });
            await this.closeMaintenance(lease, session);
            return this.result(lease, session, false);
          },
          {
            onFallback: () => {
              fallbackUsed = true;
            },
          }
        );
      } catch (error) {
        if (!fallbackUsed) throw error;
        result = await this.recoverStandaloneEndedLease(
          leaseId,
          LeaseStatus.EXPIRED,
          error
        );
      }
      result.lease.$session(null);
      result.fallbackUsed = fallbackUsed;
      if (fallbackUsed) {
        result.warnings.push(
          `Transactions unavailable; expiry by ${actorId} used the recoverable standalone fallback`
        );
      }
      return result;
    });
  }

  async processDueTerminations(now = new Date()): Promise<{
    processed: number;
    errors: Array<{ leaseId: string; error: string }>;
  }> {
    const dueLeases = await Lease.find({
      status: LeaseStatus.ACTIVE,
      terminatedDate: { $lte: now },
      terminationReason: { $exists: true, $ne: "" },
      deletedAt: null,
    }).select("_id terminatedBy terminatedDate terminationReason terminationNotice");
    const errors: Array<{ leaseId: string; error: string }> = [];
    let processed = 0;

    for (const lease of dueLeases) {
      try {
        await this.terminateLease(String(lease._id), {
          actorId: lease.terminatedBy ? String(lease.terminatedBy) : undefined,
          terminationDate: lease.terminatedDate ?? now,
          reason: lease.terminationReason ?? "Scheduled termination",
          notice: lease.terminationNotice,
          forceEffective: true,
        });
        processed += 1;
      } catch (error) {
        errors.push({
          leaseId: String(lease._id),
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { processed, errors };
  }

  async processDueActivations(now = new Date()): Promise<{
    processed: number;
    errors: Array<{ leaseId: string; error: string }>;
  }> {
    const dueLeases = await Lease.find({
      status: LeaseStatus.PENDING,
      signedDate: { $exists: true },
      startDate: { $lte: now },
      deletedAt: null,
    }).select("_id signedBy signatureData signatureIpAddress");
    const errors: Array<{ leaseId: string; error: string }> = [];
    let processed = 0;

    for (const lease of dueLeases) {
      try {
        await this.activateLease(String(lease._id), {
          actorId: lease.signedBy ? String(lease.signedBy) : undefined,
          signature: lease.signatureData,
          ipAddress: lease.signatureIpAddress,
        });
        processed += 1;
      } catch (error) {
        errors.push({
          leaseId: String(lease._id),
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { processed, errors };
  }

  private async activateInSession(
    leaseId: string,
    input: ActivateLeaseInput,
    session?: ClientSession
  ): Promise<LeaseLifecycleResult> {
    const lease = await this.getLease(leaseId, session);
    const allowedStatuses = [
      LeaseStatus.DRAFT,
      LeaseStatus.PENDING,
      LeaseStatus.PENDING_SIGNATURE,
      LeaseStatus.ACTIVE,
    ];
    if (!allowedStatuses.includes(lease.status)) {
      throw new Error(`Lease cannot be activated from ${lease.status}`);
    }
    if (input.recordSignature && !isLeaseSignableStatus(lease.status)) {
      throw new Error(`Lease cannot be signed from ${lease.status}`);
    }
    if (input.recordSignature && (!input.actorId || !input.signature?.trim())) {
      throw new Error("Digital signature and signing actor are required");
    }

    await this.assertNoOverlap(lease, session);
    const scheduled = isFutureCalendarDate(lease.startDate);
    const unitSnapshot = scheduled
      ? undefined
      : await this.assertUnitCanBeOccupied(lease, session);
    const leaseSnapshot: LeaseSnapshot = {
      status: lease.status,
      signedDate: lease.signedDate,
      signedBy: lease.signedBy,
      signatureData: lease.signatureData,
      signatureIpAddress: lease.signatureIpAddress,
    };
    let invoiceGeneration: GenerationResult | undefined;

    try {
      if (unitSnapshot) {
        await this.claimUnitForActivation(lease, unitSnapshot, session);
      }
      lease.$session(session ?? null);
      if (lease.terms?.paymentConfig?.autoGenerateInvoices) {
        invoiceGeneration =
          await autoInvoiceGenerationService.generateInvoicesForLease(
            String(lease._id),
            {
              generateOnLeaseCreation: true,
              generateMonthlyRent: true,
              generateSecurityDeposit: lease.terms.securityDeposit > 0,
              advanceMonths:
                lease.terms.paymentConfig?.advancePaymentMonths ?? 0,
              gracePeriodDays:
                lease.terms.paymentConfig?.lateFeeConfig?.gracePeriodDays ?? 5,
              autoIssue: false,
              autoEmail: lease.terms.paymentConfig?.autoEmailInvoices ?? false,
            },
            { session, skipEmail: true }
          );
        if (!invoiceGeneration.success) {
          throw new Error(
            `Invoice generation failed: ${invoiceGeneration.errors.join(", ")}`
          );
        }
      }

      lease.status = scheduled ? LeaseStatus.PENDING : LeaseStatus.ACTIVE;
      // Signing is an explicit lifecycle intent. Admin activation (including
      // immediate active creation) must not manufacture signature metadata.
      if (input.recordSignature) {
        lease.signedDate ??= new Date();
        lease.signedBy = asObjectId(input.actorId!, "actor ID");
        lease.signatureData = input.signature!.trim();
        if (input.ipAddress) lease.signatureIpAddress = input.ipAddress;
      }
      await lease.save({ session });

      const warnings = [...(invoiceGeneration?.warnings ?? [])];
      return {
        ...this.result(lease, session, scheduled),
        invoiceGeneration,
        warnings,
      };
    } catch (error) {
      if (!session) {
        await this.rollbackStandaloneActivation(
          lease,
          leaseSnapshot,
          unitSnapshot,
          invoiceGeneration
        );
      }
      throw error;
    }
  }

  private async terminateInSession(
    leaseId: string,
    input: TerminateLeaseInput,
    session?: ClientSession
  ): Promise<LeaseLifecycleResult> {
    const lease = await this.getLease(leaseId, session);
    if (lease.status === LeaseStatus.TERMINATED) {
      await this.reconcileEndedLease(lease, session);
      return this.result(lease, session, false);
    }
    if (!isLeaseTerminableStatus(lease.status)) {
      throw new Error(`A ${lease.status} lease cannot be terminated`);
    }
    if (!input.reason?.trim()) {
      throw new Error("Termination reason is required");
    }
    const terminationDateError = getTerminationDateError(
      input.terminationDate
    );
    if (terminationDateError) {
      throw new Error(terminationDateError);
    }

    // Only an ACTIVE lease can defer its termination: the due-termination cron
    // sweeps status ACTIVE, so scheduling any other status would park the
    // lease with a terminatedDate nothing ever acts on. Ending an expired or
    // pending lease therefore always takes effect immediately.
    const scheduled =
      lease.status === LeaseStatus.ACTIVE &&
      !input.forceEffective &&
      isFutureCalendarDate(input.terminationDate);
    lease.$session(session ?? null);
    lease.terminatedDate = input.terminationDate;
    if (input.actorId) {
      lease.terminatedBy = asObjectId(input.actorId, "actor ID");
    }
    lease.terminationReason = input.reason.trim();
    if (input.notice) lease.terminationNotice = input.notice;
    if (input.notes) {
      lease.notes = [lease.notes, input.notes].filter(Boolean).join("\n");
    }
    if (!scheduled) {
      lease.status = LeaseStatus.TERMINATED;
    }
    await lease.save({ session });

    if (!scheduled) {
      await this.closeMaintenance(lease, session);
    }
    return this.result(lease, session, scheduled);
  }

  /**
   * Finish an ended lease's idempotent cascades without saving the lease again.
   * This is used when a standalone MongoDB write persisted the terminal status
   * before a post-save side effect failed, and when an operator retries later.
   */
  private async reconcileEndedLease(
    lease: InstanceType<typeof Lease>,
    session?: ClientSession
  ): Promise<void> {
    await this.releaseUnitForEndedLease(lease, session);
    await lease.handleLeaseStatusSideEffects({ session });
    await this.closeMaintenance(lease, session);
  }

  private async releaseUnitForEndedLease(
    lease: InstanceType<typeof Lease>,
    session?: ClientSession
  ): Promise<void> {
    const property = await Property.findById(lease.propertyId)
      .session(session ?? null)
      .lean();
    const unit = property?.units?.find((candidate) =>
      sameId(candidate?._id, lease.unitId)
    );

    // Already released, missing, or owned by a newer lease: there is nothing
    // safe to change. In particular, never vacate another lease's claim.
    if (!property || !unit || !sameId(unit.currentLeaseId, lease._id)) return;

    const propertyStatus = calculatePropertyStatusFromUnits(
      property.units?.map((candidate) =>
        sameId(candidate?._id, lease.unitId)
          ? PropertyStatus.AVAILABLE
          : candidate?.status
      ) ?? [],
      property.status
    );

    await Property.updateOne(
      {
        _id: lease.propertyId,
        units: {
          $elemMatch: {
            _id: lease.unitId,
            currentLeaseId: lease._id,
          },
        },
      },
      {
        $set: {
          "units.$.status": PropertyStatus.AVAILABLE,
          status: propertyStatus,
        },
        $inc: { __v: 1 },
        $unset: {
          "units.$.currentTenantId": 1,
          "units.$.currentLeaseId": 1,
        },
      },
      { session, runValidators: true }
    );
  }

  private async recoverStandaloneEndedLease(
    leaseId: string,
    expectedStatus: LeaseStatus.TERMINATED | LeaseStatus.EXPIRED,
    originalError: unknown
  ): Promise<LeaseLifecycleResult> {
    const lease = await this.getLease(leaseId);
    if (lease.status !== expectedStatus) throw originalError;

    try {
      await this.reconcileEndedLease(lease);
    } catch (recoveryError) {
      throw new Error(
        `Lease ${expectedStatus} status persisted, but automatic lifecycle recovery failed: ${
          recoveryError instanceof Error
            ? recoveryError.message
            : String(recoveryError)
        }. Initial failure: ${
          originalError instanceof Error ? originalError.message : String(originalError)
        }`
      );
    }

    const result = this.result(lease, undefined, false);
    result.warnings.push(
      `Recovered ${expectedStatus} lease cascades after the initial standalone save failed: ${
        originalError instanceof Error ? originalError.message : String(originalError)
      }`
    );
    return result;
  }

  private async assertNoOverlap(
    lease: InstanceType<typeof Lease>,
    session?: ClientSession
  ): Promise<void> {
    const overlap = await Lease.findOne({
      _id: { $ne: lease._id },
      propertyId: lease.propertyId,
      unitId: lease.unitId,
      status: { $in: UNIT_RESERVING_LEASE_STATUSES },
      startDate: { $lte: lease.endDate },
      endDate: { $gte: lease.startDate },
      deletedAt: null,
    })
      .select("_id")
      .session(session ?? null)
      .lean();
    if (overlap) {
      throw new Error("Lease dates overlap with an existing lease for this unit");
    }
  }

  private async assertUnitCanBeOccupied(
    lease: InstanceType<typeof Lease>,
    session?: ClientSession
  ): Promise<UnitSnapshot> {
    const property = await Property.findById(lease.propertyId)
      .session(session ?? null)
      .lean();
    if (!property) throw new Error("Property not found");
    const unit = property.units?.find((candidate) =>
      sameId(candidate?._id, lease.unitId)
    );
    if (!unit) throw new Error("Unit not found in this property");
    if (
      unit.currentLeaseId &&
      !sameId(unit.currentLeaseId, lease._id)
    ) {
      throw new Error("Unit is already assigned to another lease");
    }
    if (
      unit.status !== PropertyStatus.AVAILABLE &&
      !sameId(unit.currentLeaseId, lease._id)
    ) {
      throw new Error(`Unit is ${unit.status} and cannot be occupied`);
    }

    return {
      propertyStatus: property.status,
      unitStatus: unit.status,
      currentTenantId: unit.currentTenantId,
      currentLeaseId: unit.currentLeaseId,
      occupiedPropertyStatus: calculatePropertyStatusFromUnits(
        property.units?.map((candidate) =>
          sameId(candidate?._id, lease.unitId)
            ? PropertyStatus.OCCUPIED
            : candidate?.status
        ) ?? [],
        property.status
      ),
    };
  }

  private async claimUnitForActivation(
    lease: InstanceType<typeof Lease>,
    snapshot: UnitSnapshot,
    session?: ClientSession
  ): Promise<void> {
    const claimed = await Property.updateOne(
      {
        _id: lease.propertyId,
        units: {
          $elemMatch: {
            _id: lease.unitId,
            status: snapshot.unitStatus,
            currentLeaseId: snapshot.currentLeaseId ?? null,
          },
        },
      },
      {
        $set: {
          "units.$.status": PropertyStatus.OCCUPIED,
          "units.$.currentTenantId": lease.tenantId,
          "units.$.currentLeaseId": lease._id,
          status: snapshot.occupiedPropertyStatus,
        },
        $inc: { __v: 1 },
      },
      { session, runValidators: true }
    );
    if (claimed.matchedCount !== 1) {
      throw new Error(
        "Unit occupancy changed during activation; refresh and retry"
      );
    }
  }

  private async closeMaintenance(
    lease: InstanceType<typeof Lease>,
    session?: ClientSession
  ): Promise<void> {
    await MaintenanceRequest.updateMany(
      {
        propertyId: lease.propertyId,
        tenantId: lease.tenantId,
        ...(lease.unitId
          ? {
              $or: [
                { unitId: lease.unitId },
                { unitId: null },
                { unitId: { $exists: false } },
              ],
            }
          : {}),
        status: {
          $in: [
            MaintenanceStatus.SUBMITTED,
            MaintenanceStatus.ASSIGNED,
            MaintenanceStatus.IN_PROGRESS,
          ],
        },
      },
      {
        $set: {
          status: MaintenanceStatus.CANCELLED,
          notes: "Lease ended - maintenance request cancelled",
        },
      },
      { session }
    );
  }

  private async rollbackStandaloneActivation(
    lease: InstanceType<typeof Lease>,
    leaseSnapshot: LeaseSnapshot,
    unitSnapshot: UnitSnapshot | undefined,
    invoiceGeneration?: GenerationResult
  ): Promise<void> {
    if (invoiceGeneration?.invoiceIds?.length) {
      // Soft-delete as well as cancel: these invoices are artifacts of a
      // failed activation, and a deletedAt-null cancelled invoice would count
      // as "existing" in duplicate checks and unique indexes, blocking the
      // schedule from being regenerated when activation is retried.
      await Invoice.updateMany(
        { _id: { $in: invoiceGeneration.invoiceIds } },
        {
          $set: {
            status: InvoiceStatus.CANCELLED,
            balanceRemaining: 0,
            deletedAt: new Date(),
            "metadata.lifecycleRollback": true,
          },
        }
      );
    }

    const leaseSet: Record<string, unknown> = { status: leaseSnapshot.status };
    const leaseUnset: Record<string, 1> = {};
    setOrUnset(leaseSet, leaseUnset, "signedDate", leaseSnapshot.signedDate);
    setOrUnset(leaseSet, leaseUnset, "signedBy", leaseSnapshot.signedBy);
    setOrUnset(
      leaseSet,
      leaseUnset,
      "signatureData",
      leaseSnapshot.signatureData
    );
    setOrUnset(
      leaseSet,
      leaseUnset,
      "signatureIpAddress",
      leaseSnapshot.signatureIpAddress
    );
    await Lease.collection.updateOne(
      { _id: lease._id },
      { $set: leaseSet, ...(Object.keys(leaseUnset).length ? { $unset: leaseUnset } : {}) }
    );

    if (!unitSnapshot) return;

    const property = await Property.findById(lease.propertyId);
    const unit = property?.units?.find((candidate) =>
      sameId(candidate?._id, lease.unitId)
    );
    if (property && unit && sameId(unit.currentLeaseId, lease._id)) {
      unit.status = unitSnapshot.unitStatus;
      unit.currentTenantId = unitSnapshot.currentTenantId;
      unit.currentLeaseId = unitSnapshot.currentLeaseId;
      property.status = calculatePropertyStatusFromUnits(
        property.units?.map((candidate) => candidate?.status) ?? [],
        unitSnapshot.propertyStatus
      );
      await property.save();
    }
  }

  private async getLease(
    leaseId: string,
    session?: ClientSession
  ): Promise<InstanceType<typeof Lease>> {
    const lease = await Lease.findById(asObjectId(leaseId, "lease ID")).session(
      session ?? null
    );
    if (!lease) throw new Error("Lease not found");
    return lease as InstanceType<typeof Lease>;
  }

  private result(
    lease: InstanceType<typeof Lease>,
    session: ClientSession | undefined,
    scheduled: boolean
  ): LeaseLifecycleResult {
    return {
      lease,
      transactional: Boolean(session),
      fallbackUsed: false,
      scheduled,
      warnings: [],
    };
  }

  // Fast duplicate-call guard for one process only. Cross-instance activation
  // safety is provided by withUnitLifecycleLock plus database CAS/transactions.
  //
  // Entries expire after STALE_OPERATION_MS: the guard exists to absorb a
  // double-click, and no healthy lifecycle operation runs for minutes. Without
  // the expiry, one hung DB call would leave its lease permanently reporting
  // "already in progress" until the server restarted.
  private static readonly STALE_OPERATION_MS = 2 * 60 * 1000;

  private async withProcessLeaseGuard<T>(
    leaseId: string,
    operation: () => Promise<T>
  ): Promise<T> {
    const startedAt = this.operationsInProgress.get(leaseId);
    if (
      startedAt !== undefined &&
      Date.now() - startedAt < LeaseLifecycleDAL.STALE_OPERATION_MS
    ) {
      throw new Error(
        "A lease lifecycle operation is already in progress. Please wait a moment and try again."
      );
    }
    const claimedAt = Date.now();
    this.operationsInProgress.set(leaseId, claimedAt);
    try {
      return await operation();
    } finally {
      // Release only our own claim: a stale entry we displaced may still have
      // its original operation running, and when that one finally settles it
      // must not wipe out whoever holds the slot now.
      if (this.operationsInProgress.get(leaseId) === claimedAt) {
        this.operationsInProgress.delete(leaseId);
      }
    }
  }
}

export const leaseLifecycleDAL = new LeaseLifecycleDAL();
