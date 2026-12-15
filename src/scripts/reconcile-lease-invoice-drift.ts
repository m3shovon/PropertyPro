/**
 * Reconcile invoices and deposit trackers that stopped agreeing with the lease
 * that produced them.
 *
 * Repairs the damage from the PENDING-lease edit hole: a lease activated ahead
 * of its start date generated its whole invoice schedule and then parked at
 * PENDING, where editing it neither rebuilt the schedule nor refused the edit.
 * The rows it left behind describe the lease as it used to be — the old rent,
 * the old dates, the old tenant denormalized onto every invoice — and nothing
 * downstream repairs them: activation re-runs generation, but the
 * (leaseId, category, dueDate) idempotency guard reads the stale rows as
 * periods already billed and skips their replacements. Those leases are now
 * ACTIVE, still billing the wrong numbers.
 *
 * The code path that was fixed is the same one this uses to repair, so the
 * script does no invoice arithmetic of its own.
 *
 * Complements `db:reconcile-lease-billing`, which finds invoices that are
 * MISSING from active leases. This one finds invoices that are PRESENT and
 * wrong, and it looks at PENDING leases too.
 *
 * Dry run (default — reads only, writes nothing):
 *   pnpm run db:reconcile-invoice-drift
 *
 * Apply deterministic repairs after a snapshot is stored:
 *   RECONCILE_APPLY=1 RECONCILE_CONFIRM=INVOICE_DRIFT \
 *     pnpm run db:reconcile-invoice-drift
 *
 * Limit to one lease (either form works, and both modes accept it):
 *   RECONCILE_LEASE_ID=<lease _id> pnpm run db:reconcile-invoice-drift
 */

import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose, { Types } from "mongoose";

const APPLY = process.env.RECONCILE_APPLY === "1";
const CONFIRMED = process.env.RECONCILE_CONFIRM === "INVOICE_DRIFT";
const ONLY_LEASE_ID = process.env.RECONCILE_LEASE_ID?.trim();

type DriftAction =
  | {
      kind: "rebuild_schedule";
      leaseId: string;
      leaseNumber?: string;
      leaseStatus: string;
      /** One line per invoice that disagrees, for the operator's eyes. */
      reasons: string[];
    }
  | {
      kind: "repoint_invoices";
      leaseId: string;
      leaseNumber?: string;
      leaseStatus: string;
      invoiceIds: string[];
      reason: string;
    }
  | {
      kind: "repoint_deposit";
      leaseId: string;
      leaseNumber?: string;
      depositId: string;
      reason: string;
    }
  | {
      kind: "manual_review";
      leaseId: string;
      leaseNumber?: string;
      scope: "invoice" | "deposit";
      reason: string;
    }
  | {
      kind: "skipped_by_configuration";
      leaseId: string;
      leaseNumber?: string;
      reason: string;
    };

function sameId(left: unknown, right: unknown): boolean {
  if (!left && !right) return true;
  return String(left ?? "") === String(right ?? "");
}

function money(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function startOfDay(value: Date): Date {
  const copy = new Date(value);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function endOfDay(value: Date): Date {
  const copy = new Date(value);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

function sameMonth(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth()
  );
}

function shortDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

async function main() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required");
  }
  if (ONLY_LEASE_ID && !mongoose.isValidObjectId(ONLY_LEASE_ID)) {
    throw new Error(`RECONCILE_LEASE_ID is not a valid id: ${ONLY_LEASE_ID}`);
  }
  if (APPLY && !CONFIRMED) {
    throw new Error("Apply requires RECONCILE_CONFIRM=INVOICE_DRIFT");
  }

  await mongoose.connect(process.env.MONGODB_URI, {
    bufferCommands: false,
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 30000,
  });

  // Imported after the connection so the models register against it, matching
  // the other reconcile scripts.
  const { Invoice, Lease, SecurityDeposit } = await import("@/models");
  const { InvoiceStatus, InvoiceType, SecurityDepositStatus } = await import(
    "@/types"
  );
  const { LEASE_SCHEDULE_BEARING_STATUSES } = await import(
    "@/lib/leases/lifecycle-algorithms"
  );
  const { rebuildScheduledInvoicesForLease } = await import(
    "@/lib/leases/billing-resync"
  );

  try {
    const now = new Date();
    const leaseQuery: Record<string, unknown> = {
      status: { $in: [...LEASE_SCHEDULE_BEARING_STATUSES] },
      deletedAt: null,
    };
    if (ONLY_LEASE_ID) leaseQuery._id = new Types.ObjectId(ONLY_LEASE_ID);

    const leases = await Lease.find(leaseQuery);

    const actions: DriftAction[] = [];
    const summary = {
      leasesInspected: leases.length,
      invoicesInspected: 0,
      leasesNeedingRebuild: 0,
      invoicesToRepoint: 0,
      depositsToRepoint: 0,
      manualReviewRequired: 0,
      skippedByConfiguration: 0,
    };

    for (const lease of leases) {
      const leaseId = String(lease._id);
      const leaseNumber = lease.leaseNumber;
      const leaseStatus = String(lease.status);
      const leaseStart = startOfDay(new Date(lease.startDate));
      const leaseEnd = endOfDay(new Date(lease.endDate));
      const rentAmount = money(lease.terms?.rentAmount);

      const invoices = await Invoice.find({
        leaseId: lease._id,
        deletedAt: null,
        status: { $ne: InvoiceStatus.CANCELLED },
      }).lean();
      summary.invoicesInspected += invoices.length;

      const rebuildReasons: string[] = [];
      const identityOnlyInvoiceIds: string[] = [];

      for (const invoice of invoices as any[]) {
        const dueDate = new Date(invoice.dueDate);
        const issueDate = new Date(invoice.issueDate);

        const identityDrift =
          !sameId(invoice.tenantId, lease.tenantId) ||
          !sameId(invoice.propertyId, lease.propertyId) ||
          !sameId(invoice.unitId, lease.unitId);

        // Anything the tenant has paid into, even partly. Re-pointing or
        // voiding such a row moves money between people, which is never a
        // decision a script should make.
        const carriesMoney =
          money(invoice.amountPaid) > 0 ||
          (invoice.paymentIds?.length ?? 0) > 0;

        // Rent is the only charge whose due date must fall inside the lease
        // period. A security deposit is deliberately due 7 days BEFORE move-in,
        // and late fees, utilities and one-off charges are due whenever the
        // event that caused them says — treating any of those as out-of-period
        // flags every healthy lease in the portfolio.
        const isRent = invoice.category === InvoiceType.RENT;
        const outOfPeriod =
          isRent && (dueDate < leaseStart || dueDate > leaseEnd);

        // Proration legitimately makes the first and last month differ from the
        // headline rent, so those are never counted as drift. Every other rent
        // period should equal terms.rentAmount exactly.
        const proratable =
          sameMonth(dueDate, new Date(lease.startDate)) ||
          sameMonth(dueDate, new Date(lease.endDate));
        const amountDrift =
          isRent &&
          !proratable &&
          rentAmount > 0 &&
          money(invoice.totalAmount) !== rentAmount;

        if (!identityDrift && !outOfPeriod && !amountDrift) continue;

        // Only an unbilled, unpaid, not-yet-issued row is safe to touch. The
        // same test `rebuildScheduledInvoicesForLease` applies, so anything it
        // would refuse is escalated here rather than silently left behind.
        const repairable =
          invoice.status === InvoiceStatus.SCHEDULED &&
          issueDate > now &&
          !carriesMoney;

        const detail = [
          identityDrift && "tenant/property/unit",
          amountDrift &&
            `amount ${money(invoice.totalAmount)} vs lease rent ${rentAmount}`,
          outOfPeriod && `due ${shortDate(dueDate)} outside the lease period`,
        ]
          .filter(Boolean)
          .join(", ");

        if (!repairable) {
          actions.push({
            kind: "manual_review",
            leaseId,
            leaseNumber,
            scope: "invoice",
            reason: `Invoice ${invoice.invoiceNumber} (${invoice.status}${
              carriesMoney ? ", has payments" : ""
            }) disagrees with the lease: ${detail}. Too late to rebuild automatically — reconcile it by hand.`,
          });
          summary.manualReviewRequired += 1;
          continue;
        }

        if (amountDrift || outOfPeriod) {
          // Needs the amounts and periods recomputed, which only regeneration
          // can do correctly.
          rebuildReasons.push(`Invoice ${invoice.invoiceNumber}: ${detail}`);
        } else {
          // Identity alone. Re-pointing the three ids in place is far less
          // disruptive than a rebuild, which would retire these invoice numbers
          // and issue new ones for periods that are otherwise correct.
          identityOnlyInvoiceIds.push(String(invoice._id));
        }
      }

      if (rebuildReasons.length > 0) {
        if (!lease.terms?.paymentConfig?.autoGenerateInvoices) {
          // The rebuild deliberately refuses to void a manually-billed lease's
          // schedule, because nothing would regenerate it.
          actions.push({
            kind: "skipped_by_configuration",
            leaseId,
            leaseNumber,
            reason: `Lease bills manually, so its schedule cannot be rebuilt automatically. Drift found: ${rebuildReasons.join(
              "; "
            )}`,
          });
          summary.skippedByConfiguration += 1;
        } else {
          actions.push({
            kind: "rebuild_schedule",
            leaseId,
            leaseNumber,
            leaseStatus,
            reasons: rebuildReasons,
          });
          summary.leasesNeedingRebuild += 1;
        }
      } else if (identityOnlyInvoiceIds.length > 0) {
        // Only when no rebuild is queued: a rebuild regenerates these rows from
        // the lease anyway, so re-pointing them first would be wasted writes.
        actions.push({
          kind: "repoint_invoices",
          leaseId,
          leaseNumber,
          leaseStatus,
          invoiceIds: identityOnlyInvoiceIds,
          reason: `${identityOnlyInvoiceIds.length} unbilled invoice(s) name a different tenant/property/unit than the lease.`,
        });
        summary.invoicesToRepoint += identityOnlyInvoiceIds.length;
      }

      // The deposit tracker denormalizes the same three ids and no rebuild
      // touches it — this is the piece that made freezing identity on PENDING
      // the right call rather than relying on regeneration alone.
      const deposit: any = await SecurityDeposit.findOne({
        leaseId: lease._id,
        deletedAt: null,
      }).lean();
      if (deposit) {
        const depositDrift =
          !sameId(deposit.tenantId, lease.tenantId) ||
          !sameId(deposit.propertyId, lease.propertyId) ||
          !sameId(deposit.unitId, lease.unitId);
        if (depositDrift) {
          const hasCashEvidence =
            money(deposit.collectedAmount) > 0 ||
            deposit.collectedPaymentId ||
            (deposit.collectionPaymentIds?.length ?? 0) > 0 ||
            deposit.refundId ||
            money(deposit.refundAmount) > 0 ||
            (deposit.deductions?.length ?? 0) > 0 ||
            deposit.status !== SecurityDepositStatus.PENDING;

          if (hasCashEvidence) {
            actions.push({
              kind: "manual_review",
              leaseId,
              leaseNumber,
              scope: "deposit",
              reason: `Security deposit ${deposit._id} names a different tenant/property/unit than the lease and already has money or activity against it. Re-pointing it would move a held deposit between people — resolve by hand.`,
            });
            summary.manualReviewRequired += 1;
          } else {
            actions.push({
              kind: "repoint_deposit",
              leaseId,
              leaseNumber,
              depositId: String(deposit._id),
              reason:
                "Deposit tracker names a different tenant/property/unit than its lease, and holds no money yet.",
            });
            summary.depositsToRepoint += 1;
          }
        }
      }
    }

    if (!APPLY) {
      console.log(
        JSON.stringify(
          { mode: "dry-run", generatedAt: now, summary, actions },
          null,
          2
        )
      );
      return;
    }

    const deterministic = actions.filter(
      (action) =>
        action.kind === "rebuild_schedule" ||
        action.kind === "repoint_invoices" ||
        action.kind === "repoint_deposit"
    );
    if (deterministic.length === 0) {
      console.log(
        JSON.stringify(
          { mode: "apply", applied: 0, summary, note: "Nothing to repair." },
          null,
          2
        )
      );
      return;
    }

    // Snapshot everything the run may touch, before it touches any of it. Same
    // collection and shape the other reconcile scripts use, so one place holds
    // the before-state for every section.
    const db = mongoose.connection.db!;
    const runId = new Types.ObjectId().toString();
    const snapshotId = new Types.ObjectId();
    const touchedLeaseIds = [
      ...new Set(deterministic.map((action) => action.leaseId)),
    ].map((id) => new Types.ObjectId(id));

    await db.collection("reconciliation_snapshots").insertOne({
      _id: snapshotId,
      runId,
      section: "lease-invoice-drift",
      createdAt: new Date(),
      plannedActions: deterministic,
      // Read through the models' own collections rather than hardcoded names,
      // so the snapshot cannot miss a collection because of a pluralization
      // guess. Raw driver reads on purpose: soft-deleted rows have to be in the
      // before-state too, and the models' pre-find hooks would filter them out.
      leases: await Lease.collection
        .find({ _id: { $in: touchedLeaseIds } })
        .toArray(),
      invoices: await Invoice.collection
        .find({ leaseId: { $in: touchedLeaseIds } })
        .toArray(),
      securityDeposits: await SecurityDeposit.collection
        .find({ leaseId: { $in: touchedLeaseIds } })
        .toArray(),
    });

    const results: Array<Record<string, unknown>> = [];

    try {
      for (const action of deterministic) {
        try {
          if (action.kind === "rebuild_schedule") {
            const lease = await Lease.findById(action.leaseId);
            if (!lease) throw new Error("Lease disappeared mid-run");
            // The audited path: voids only unbilled future rows, regenerates
            // from the lease's current terms, and fails closed rather than
            // leaving the lease with no forward billing at all.
            const rebuild = await rebuildScheduledInvoicesForLease(
              lease as any
            );
            results.push({
              kind: action.kind,
              leaseId: action.leaseId,
              leaseNumber: action.leaseNumber,
              success: true,
              invoicesVoided: rebuild.invoicesVoided,
              invoicesGenerated: rebuild.invoicesGenerated,
              // Surfaced because a tenant may be holding one of these numbers.
              supersededInvoiceNumbers: rebuild.supersededInvoiceNumbers,
              warnings: rebuild.warnings,
            });
          } else if (action.kind === "repoint_invoices") {
            const lease = await Lease.findById(action.leaseId).select(
              "tenantId propertyId unitId"
            );
            if (!lease) throw new Error("Lease disappeared mid-run");
            const updated = await Invoice.updateMany(
              {
                _id: {
                  $in: action.invoiceIds.map((id) => new Types.ObjectId(id)),
                },
                deletedAt: null,
                // Re-assert the safety conditions at write time; the read that
                // planned this action happened before the snapshot.
                status: InvoiceStatus.SCHEDULED,
                $or: [
                  { amountPaid: { $lte: 0 } },
                  { amountPaid: { $exists: false } },
                ],
              },
              {
                $set: {
                  tenantId: lease.tenantId,
                  propertyId: lease.propertyId,
                  unitId: lease.unitId,
                },
              }
            );
            results.push({
              kind: action.kind,
              leaseId: action.leaseId,
              leaseNumber: action.leaseNumber,
              success: true,
              invoicesRepointed: updated.modifiedCount ?? 0,
              invoicesPlanned: action.invoiceIds.length,
            });
          } else if (action.kind === "repoint_deposit") {
            const lease = await Lease.findById(action.leaseId).select(
              "tenantId propertyId unitId"
            );
            if (!lease) throw new Error("Lease disappeared mid-run");
            const updated = await SecurityDeposit.updateOne(
              {
                _id: new Types.ObjectId(action.depositId),
                deletedAt: null,
                status: SecurityDepositStatus.PENDING,
              },
              {
                $set: {
                  tenantId: lease.tenantId,
                  propertyId: lease.propertyId,
                  unitId: lease.unitId,
                },
              }
            );
            results.push({
              kind: action.kind,
              leaseId: action.leaseId,
              depositId: action.depositId,
              success: true,
              modified: updated.modifiedCount ?? 0,
            });
          }
        } catch (error) {
          // One bad lease must not abandon the rest half-repaired: record it,
          // keep going, and report the failures alongside the successes.
          results.push({
            kind: action.kind,
            leaseId: action.leaseId,
            leaseNumber: action.leaseNumber,
            success: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const failed = results.filter((item) => !item.success);
      await db.collection("reconciliation_snapshots").updateOne(
        { _id: snapshotId },
        {
          $set: {
            completedAt: new Date(),
            result: { summary, succeeded: results.length - failed.length, failed: failed.length },
          },
        }
      );

      console.log(
        JSON.stringify(
          {
            mode: "apply",
            runId,
            summary,
            succeeded: results.length - failed.length,
            failed,
            results,
            manualReviewRequired: actions.filter(
              (action) => action.kind === "manual_review"
            ),
          },
          null,
          2
        )
      );
    } catch (error) {
      await db.collection("reconciliation_snapshots").updateOne(
        { _id: snapshotId },
        {
          $set: {
            failedAt: new Date(),
            failureReason:
              error instanceof Error ? error.message : String(error),
          },
        }
      );
      throw error;
    }
  } finally {
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(
    "Lease invoice-drift reconciliation failed:",
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
});
