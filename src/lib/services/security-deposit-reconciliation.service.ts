import mongoose, { Types } from "mongoose";
import Invoice from "@/models/Invoice";
import Lease from "@/models/Lease";
import SecurityDeposit from "@/models/SecurityDeposit";
import { InvoiceStatus, InvoiceType, SecurityDepositStatus } from "@/types";
import {
  depositMoney,
  securityDepositCollectionStatus,
} from "@/lib/security-deposits/accounting";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";

export type SecurityDepositReconciliationAction =
  | {
      kind: "sync_existing";
      depositId: string;
      invoiceId: string;
      leaseId: string;
      expectedState: "synced" | "reconciliation_required";
      reason: string;
      repairUnitId?: boolean;
    }
  | {
      kind: "create_from_invoice";
      invoiceId: string;
      leaseId: string;
      expectedState: "synced";
      reason: string;
    }
  | {
      kind: "flag_manual_review";
      depositId: string;
      leaseId: string;
      expectedState: "reconciliation_required";
      reason: string;
    };

export interface SecurityDepositReconciliationInspection {
  generatedAt: Date;
  summary: {
    trackers: number;
    canonicalInvoices: number;
    currentlySynced: number;
    currentlyReconciliationRequired: number;
    legacyUnclassified: number;
    safeExistingSyncs: number;
    safeTrackerCreates: number;
    manualReviewRequired: number;
    expectedSyncedAfterApply: number;
    expectedReconciliationRequiredAfterApply: number;
  };
  actions: SecurityDepositReconciliationAction[];
}

interface ReconciliationSnapshot {
  _id: Types.ObjectId;
  runId: string;
  section: "security-deposits";
  collection: string;
  createdAt: Date;
  completedAt?: Date;
  rolledBackAt?: Date;
  beforeDocuments: Array<Record<string, unknown> & { _id: Types.ObjectId }>;
  plannedActions: SecurityDepositReconciliationAction[];
  createdDocumentIds?: Types.ObjectId[];
  result?: unknown;
}

function sameId(left: unknown, right: unknown): boolean {
  return String(left ?? "") === String(right ?? "");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cashReturnStatus(status: string): boolean {
  return [
    SecurityDepositStatus.PARTIALLY_REFUNDED,
    SecurityDepositStatus.FULLY_REFUNDED,
  ].includes(status as SecurityDepositStatus);
}

function sameIdList(left: unknown[] = [], right: unknown[] = []): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => sameId(value, right[index]));
}

class SecurityDepositReconciliationService {
  async inspect(): Promise<SecurityDepositReconciliationInspection> {
    const [trackers, invoices, leases] = await Promise.all([
      SecurityDeposit.find({ deletedAt: null }).lean(),
      Invoice.find({
        category: InvoiceType.SECURITY_DEPOSIT,
        status: { $ne: InvoiceStatus.CANCELLED },
        deletedAt: null,
      })
        .sort({ createdAt: 1, _id: 1 })
        .lean(),
      Lease.find({ deletedAt: null })
        .select("_id tenantId propertyId unitId")
        .lean(),
    ]);
    const leasesById = new Map(
      leases.map((lease) => [String(lease._id), lease]),
    );

    const invoicesByLease = new Map<string, typeof invoices>();
    for (const invoice of invoices) {
      const leaseId = String(invoice.leaseId ?? "");
      if (!leaseId) continue;
      const matches = invoicesByLease.get(leaseId) ?? [];
      matches.push(invoice);
      invoicesByLease.set(leaseId, matches);
    }
    const trackersByLease = new Map(
      trackers.map((tracker) => [String(tracker.leaseId), tracker]),
    );

    const actions: SecurityDepositReconciliationAction[] = [];
    for (const tracker of trackers) {
      const depositId = String(tracker._id);
      const leaseId = String(tracker.leaseId);
      const matches = invoicesByLease.get(leaseId) ?? [];
      if (matches.length !== 1) {
        actions.push({
          kind: "flag_manual_review",
          depositId,
          leaseId,
          expectedState: "reconciliation_required",
          reason:
            matches.length === 0
              ? "No canonical security-deposit invoice exists for this legacy tracker"
              : "Multiple canonical security-deposit invoices exist for this lease",
        });
        continue;
      }

      const invoice = matches[0];
      const identityRelationshipsMatch =
        sameId(tracker.tenantId, invoice.tenantId) &&
        sameId(tracker.propertyId, invoice.propertyId);
      const unitMatches = sameId(tracker.unitId, invoice.unitId);
      const lease = leasesById.get(leaseId);
      const unitRepairIsSafe = Boolean(
        !unitMatches &&
        lease &&
        sameId(lease.tenantId, invoice.tenantId) &&
        sameId(lease.propertyId, invoice.propertyId) &&
        sameId(lease.unitId, invoice.unitId),
      );
      const amountMatches =
        depositMoney(tracker.amount) === depositMoney(invoice.totalAmount);
      if (
        !identityRelationshipsMatch ||
        (!unitMatches && !unitRepairIsSafe) ||
        !amountMatches
      ) {
        actions.push({
          kind: "flag_manual_review",
          depositId,
          leaseId,
          expectedState: "reconciliation_required",
          reason:
            !identityRelationshipsMatch || (!unitMatches && !unitRepairIsSafe)
              ? "Tracker relationships do not match its canonical invoice"
              : "Tracker amount does not match its canonical invoice",
        });
        continue;
      }

      const missingRefundMovement =
        cashReturnStatus(tracker.status) && !tracker.refundId;
      const invoicePaymentIds = invoice.paymentIds ?? [];
      const preferredPaymentId = invoicePaymentIds.at(-1);
      const expectedCollectionStatus = securityDepositCollectionStatus(
        invoice.totalAmount,
        invoice.amountPaid,
      );
      const statusMatches =
        cashReturnStatus(tracker.status) ||
        tracker.status === SecurityDepositStatus.FORFEITED ||
        tracker.status === expectedCollectionStatus;
      const projectionMatches =
        sameId(tracker.invoiceId, invoice._id) &&
        unitMatches &&
        depositMoney(tracker.collectedAmount) ===
          Math.min(
            depositMoney(invoice.totalAmount),
            depositMoney(invoice.amountPaid),
          ) &&
        sameIdList(tracker.collectionPaymentIds ?? [], invoicePaymentIds) &&
        sameId(tracker.collectedPaymentId, preferredPaymentId) &&
        statusMatches;

      if (projectionMatches) {
        if (missingRefundMovement) {
          actions.push({
            kind: "flag_manual_review",
            depositId,
            leaseId,
            expectedState: "reconciliation_required",
            reason:
              "Legacy deposit is marked refunded without an auditable PaymentRefund cash movement",
          });
        }
        continue;
      }

      actions.push({
        kind: "sync_existing",
        depositId,
        invoiceId: String(invoice._id),
        leaseId,
        expectedState: missingRefundMovement
          ? "reconciliation_required"
          : "synced",
        reason: missingRefundMovement
          ? "Invoice and receipt links can be backfilled, but the historical refund still requires cash-movement evidence"
          : unitRepairIsSafe
            ? "Canonical lease and invoice agree; repair the tracker's stale unit reference and synchronize it"
            : "Canonical invoice provides an exact relationship and amount match",
        repairUnitId: unitRepairIsSafe,
      });
    }

    for (const invoice of invoices) {
      const leaseId = String(invoice.leaseId ?? "");
      if (!leaseId || trackersByLease.has(leaseId)) continue;
      actions.push({
        kind: "create_from_invoice",
        invoiceId: String(invoice._id),
        leaseId,
        expectedState: "synced",
        reason: "Canonical invoice has no liability projection",
      });
    }

    const safeExistingSyncs = actions.filter(
      (action) => action.kind === "sync_existing",
    ).length;
    const safeTrackerCreates = actions.filter(
      (action) => action.kind === "create_from_invoice",
    ).length;
    const manualReviewRequired = actions.filter(
      (action) => action.expectedState === "reconciliation_required",
    ).length;
    const currentlySynced = trackers.filter(
      (tracker) => tracker.accountingSyncStatus === "synced",
    ).length;
    const currentlyReconciliationRequired = trackers.filter(
      (tracker) => tracker.accountingSyncStatus === "reconciliation_required",
    ).length;
    const legacyUnclassified =
      trackers.length - currentlySynced - currentlyReconciliationRequired;
    const expectedTrackerCount = trackers.length + safeTrackerCreates;
    const expectedSyncedAfterApply =
      expectedTrackerCount - manualReviewRequired;

    return {
      generatedAt: new Date(),
      summary: {
        trackers: trackers.length,
        canonicalInvoices: invoices.length,
        currentlySynced,
        currentlyReconciliationRequired,
        legacyUnclassified,
        safeExistingSyncs,
        safeTrackerCreates,
        manualReviewRequired,
        expectedSyncedAfterApply,
        expectedReconciliationRequiredAfterApply: manualReviewRequired,
      },
      actions,
    };
  }

  async applyWithSnapshot(executedBy: string): Promise<{
    runId: string;
    inspection: SecurityDepositReconciliationInspection;
    results: Array<{
      kind: SecurityDepositReconciliationAction["kind"];
      leaseId: string;
      success: boolean;
      documentId?: string;
      error?: string;
    }>;
  }> {
    const inspection = await this.inspect();
    const runId = new Types.ObjectId().toString();
    const existingIds = inspection.actions.flatMap((action) =>
      "depositId" in action ? [new Types.ObjectId(action.depositId)] : [],
    );
    const beforeDocuments = (await SecurityDeposit.collection
      .find({ _id: { $in: existingIds } })
      .toArray()) as ReconciliationSnapshot["beforeDocuments"];
    const snapshots = mongoose.connection.db!.collection(
      "reconciliation_snapshots",
    );
    const snapshotId = new Types.ObjectId();
    await snapshots.insertOne({
      _id: snapshotId,
      runId,
      section: "security-deposits",
      collection: SecurityDeposit.collection.collectionName,
      createdAt: new Date(),
      executedBy,
      beforeDocuments,
      plannedActions: inspection.actions,
      createdDocumentIds: [],
    });

    const createdDocumentIds: Types.ObjectId[] = [];
    const results: Array<{
      kind: SecurityDepositReconciliationAction["kind"];
      leaseId: string;
      success: boolean;
      documentId?: string;
      error?: string;
    }> = [];

    try {
      for (const action of inspection.actions) {
        try {
          if (action.kind === "flag_manual_review") {
            const update = await SecurityDeposit.updateOne(
              { _id: action.depositId, deletedAt: null },
              {
                $set: {
                  accountingSyncStatus: "reconciliation_required",
                  accountingSyncError: action.reason,
                  lastAccountingSyncAt: new Date(),
                },
              },
            );
            if (update.matchedCount !== 1) {
              throw new Error(
                "Deposit changed or disappeared before it was flagged",
              );
            }
            results.push({
              kind: action.kind,
              leaseId: action.leaseId,
              success: true,
              documentId: action.depositId,
            });
            continue;
          }

          if (action.kind === "sync_existing" && action.repairUnitId) {
            const invoice = await Invoice.findById(action.invoiceId)
              .select("unitId")
              .lean();
            if (!invoice?.unitId) {
              throw new Error("Canonical invoice unit was not found");
            }
            const repair = await SecurityDeposit.updateOne(
              {
                _id: action.depositId,
                leaseId: action.leaseId,
                deletedAt: null,
              },
              { $set: { unitId: invoice.unitId } },
            );
            if (repair.matchedCount !== 1) {
              throw new Error(
                "Deposit changed before its unit link was repaired",
              );
            }
          }

          const synced = await securityDepositAccountingService.syncFromInvoice(
            action.invoiceId,
          );
          if (!synced) throw new Error("Canonical invoice was not found");
          const documentId = String(synced._id);
          if (action.kind === "create_from_invoice") {
            createdDocumentIds.push(new Types.ObjectId(documentId));
            await snapshots.updateOne(
              { _id: snapshotId },
              {
                $addToSet: {
                  createdDocumentIds: new Types.ObjectId(documentId),
                },
              },
            );
          }
          results.push({
            kind: action.kind,
            leaseId: action.leaseId,
            success: true,
            documentId,
          });
        } catch (error) {
          results.push({
            kind: action.kind,
            leaseId: action.leaseId,
            success: false,
            error: errorText(error),
          });
        }
      }

      await snapshots.updateOne(
        { _id: snapshotId },
        {
          $set: {
            completedAt: new Date(),
            result: { results, createdDocumentIds },
          },
        },
      );
      return { runId, inspection, results };
    } catch (error) {
      await snapshots.updateOne(
        { _id: snapshotId },
        {
          $set: {
            failedAt: new Date(),
            failureReason: errorText(error).slice(0, 1000),
            result: { results, createdDocumentIds },
          },
        },
      );
      throw error;
    }
  }

  async rollbackSnapshot(
    runId: string,
    executedBy: string,
  ): Promise<{
    restored: number;
    removedCreated: number;
  }> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new Error("Invalid reconciliation run ID");
    }
    const snapshots =
      mongoose.connection.db!.collection<ReconciliationSnapshot>(
        "reconciliation_snapshots",
      );
    const snapshot = await snapshots.findOne({
      runId,
      section: "security-deposits",
    });
    if (!snapshot) throw new Error("Security-deposit snapshot not found");
    if (!snapshot.completedAt)
      throw new Error("Reconciliation run did not complete");
    if (snapshot.rolledBackAt)
      throw new Error("Snapshot was already rolled back");

    const trackedIds = snapshot.beforeDocuments.map((document) => document._id);
    const current = await SecurityDeposit.collection
      .find(
        { _id: { $in: trackedIds } },
        { projection: { _id: 1, updatedAt: 1 } },
      )
      .toArray();
    const changedAfterRun = current.filter(
      (document) =>
        document.updatedAt &&
        new Date(document.updatedAt).getTime() >
          new Date(snapshot.completedAt as Date).getTime(),
    );
    if (changedAfterRun.length > 0) {
      throw new Error(
        "Rollback refused because one or more deposits changed after reconciliation",
      );
    }

    let restored = 0;
    for (const document of snapshot.beforeDocuments) {
      const result = await SecurityDeposit.collection.replaceOne(
        { _id: document._id },
        document,
        { upsert: true },
      );
      restored += result.modifiedCount + result.upsertedCount;
    }
    const removal = await SecurityDeposit.collection.deleteMany({
      _id: { $in: snapshot.createdDocumentIds ?? [] },
    });
    await snapshots.updateOne(
      { _id: snapshot._id },
      {
        $set: {
          rolledBackAt: new Date(),
          rolledBackBy: executedBy,
          rollbackResult: {
            restored,
            removedCreated: removal.deletedCount,
          },
        },
      },
    );
    return { restored, removedCreated: removal.deletedCount };
  }
}

export const securityDepositReconciliationService =
  new SecurityDepositReconciliationService();
