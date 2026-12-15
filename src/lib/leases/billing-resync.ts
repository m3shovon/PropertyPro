import { ClientSession } from "mongoose";
import { Invoice } from "@/models";
import { InvoiceStatus, type ILease } from "@/types";
import { autoInvoiceGenerationService } from "@/lib/services/auto-invoice-generation.service";
import {
  hasGeneratedInvoiceSchedule,
  LEASE_REBUILDABLE_INVOICE_STATUSES,
} from "@/lib/leases/lifecycle-algorithms";
import { withOptionalTransaction } from "@/lib/optional-transaction";

export interface ScheduleRebuildResult {
  /** Stale SCHEDULED invoices voided because the lease they described changed. */
  invoicesVoided: number;
  /** Fresh invoices generated from the lease's new terms. */
  invoicesGenerated: number;
  /**
   * Invoice numbers that were replaced. A regenerated invoice gets a new
   * number, so a tenant holding the old one has no way to connect the two
   * without this list surfacing in the response and the audit trail.
   */
  supersededInvoiceNumbers: string[];
  warnings: string[];
}

/**
 * Rebuild the not-yet-billed part of a lease's invoice schedule after its
 * billing-critical fields were edited.
 *
 * Only invoices that are still SCHEDULED with nothing paid against them are
 * touched: those are a forecast the lease produced, so once the lease changes
 * they are simply wrong. Anything ISSUED, PARTIAL, OVERDUE, or PAID is left
 * alone — the edit route refuses the change outright when those exist, so
 * reaching them here would mean the guard was bypassed.
 *
 * The stale rows are cancelled *and* soft-deleted, matching the activation
 * rollback path: a live CANCELLED invoice would still occupy the unique
 * (leaseId, category, dueDate) slot and block the replacement from being
 * written for the same period.
 */
export async function rebuildScheduledInvoicesForLease(
  lease: ILease & { _id: unknown },
  session?: ClientSession
): Promise<ScheduleRebuildResult> {
  const result: ScheduleRebuildResult = {
    invoicesVoided: 0,
    invoicesGenerated: 0,
    supersededInvoiceNumbers: [],
    warnings: [],
  };

  // Only a lease that already owns a schedule has one worth rebuilding.
  //
  // That means ACTIVE *and* PENDING. A lease activated before its start date
  // generated its whole schedule and then parked at PENDING, so it looks
  // pre-billing while holding invoices — and skipping it here left those
  // invoices describing the lease as it was before the edit, permanently:
  // activation re-runs generation, but the (leaseId, category, dueDate)
  // idempotency guard treats the stale rows as periods already billed and
  // skips their replacements, so nothing downstream ever repairs them.
  //
  // Ended leases had their unbilled charges voided at lease end, and DRAFT /
  // PENDING_SIGNATURE have not been billed at all — activation will generate
  // their schedule from the already-updated terms.
  if (!hasGeneratedInvoiceSchedule(lease.status)) {
    return result;
  }

  // Decide BEFORE destroying anything. If this lease will not auto-generate,
  // voiding its schedule is a one-way trip: nothing regenerates it, the
  // reconciliation service skips manual leases by configuration, and the
  // soft-deleted invoices disappear from every list. Leaving a stale schedule
  // in place is recoverable by hand; deleting the lease's entire remaining
  // billing run is not.
  if (!lease.terms?.paymentConfig?.autoGenerateInvoices) {
    result.warnings.push(
      "This lease bills manually, so its existing scheduled invoices were left untouched. Review them — they may no longer match the updated lease terms."
    );
    return result;
  }

  // Void-then-regenerate must be all-or-nothing. Halfway through, the lease has
  // no forward schedule at all: nobody gets billed and nothing says why. The
  // caller normally supplies the session that also covers the lease save, so
  // the edit and its schedule stand or fall together; a bare call still gets
  // its own transaction rather than running unprotected.
  const run = async (activeSession?: ClientSession) => {
    // Only periods that have NOT started billing yet may be rebuilt.
    //
    // `issueDate > now` is the line, not the stored status: the app derives an
    // invoice's displayed status from its dates, so a row still stored as
    // SCHEDULED whose issue date has passed is already showing to the tenant as
    // a live bill. Voiding and re-cutting those would rewrite invoices someone
    // has already been handed — and on an install whose status cron is not
    // running, that would be the lease's entire elapsed history.
    const now = new Date();
    const voidFilter = {
      leaseId: lease._id,
      status: { $in: LEASE_REBUILDABLE_INVOICE_STATUSES },
      issueDate: { $gt: now },
      $or: [{ amountPaid: { $lte: 0 } }, { amountPaid: { $exists: false } }],
      deletedAt: null,
    };

    // Remember exactly which rows are about to be voided. On a replica set the
    // transaction undoes them for us; on standalone MongoDB
    // withOptionalTransaction runs us with no session, and without this list a
    // failed regeneration would leave the lease's forward billing deleted with
    // no way back. Same compensation shape the lifecycle DAL uses for its own
    // standalone fallback.
    // Always read them, not just on the standalone path: the numbers go into
    // the response so the operator can see which bills were reissued, and the
    // ids are what the standalone compensation restores.
    const doomed = await Invoice.find(voidFilter)
      .select("_id invoiceNumber")
      .session(activeSession ?? null)
      .lean();
    result.supersededInvoiceNumbers = doomed
      .map((invoice) => invoice.invoiceNumber)
      .filter(Boolean) as string[];

    const voided = await Invoice.updateMany(
      voidFilter,
      {
        $set: {
          status: InvoiceStatus.CANCELLED,
          balanceRemaining: 0,
          deletedAt: new Date(),
          "metadata.supersededByLeaseEdit": true,
        },
      },
      activeSession ? { session: activeSession } : {}
    );
    result.invoicesVoided = voided.modifiedCount ?? 0;

    /** Put the voided schedule back when there is no transaction to do it. */
    const restoreVoided = async () => {
      if (activeSession || doomed.length === 0) return;
      await Invoice.updateMany(
        { _id: { $in: doomed.map((invoice) => invoice._id) } },
        {
          $set: { status: InvoiceStatus.SCHEDULED, deletedAt: null },
          $unset: { "metadata.supersededByLeaseEdit": 1 },
        }
      );
    };

    let generation;
    try {
      generation = await autoInvoiceGenerationService.generateInvoicesForLease(
        String(lease._id),
        {
          generateOnLeaseCreation: true,
          generateMonthlyRent: true,
          generateSecurityDeposit: (lease.terms?.securityDeposit ?? 0) > 0,
          advanceMonths: lease.terms?.paymentConfig?.advancePaymentMonths ?? 0,
          gracePeriodDays:
            lease.terms?.paymentConfig?.lateFeeConfig?.gracePeriodDays ?? 5,
          autoIssue: false,
          autoEmail: false,
        },
        { session: activeSession, skipEmail: true }
      );
    } catch (error) {
      await restoreVoided();
      throw error;
    }

    if (!generation.success) {
      await restoreVoided();
      // Throw rather than warn: the schedule has just been voided, so a silent
      // failure here would leave the lease billing nothing at all.
      throw new Error(
        `Could not rebuild the invoice schedule after the lease edit: ${generation.errors.join(
          ", "
        )}`
      );
    }

    // Fail closed on a net-destructive rebuild. Generation can report success
    // while producing nothing — the double-billing guard skips periods it
    // believes are already charged — and that outcome combined with a non-zero
    // void count means the edit just deleted the lease's forward billing and
    // replaced it with nothing.
    if (voided.modifiedCount > 0 && generation.invoicesGenerated === 0) {
      await restoreVoided();
      throw new Error(
        `Rebuilding the invoice schedule voided ${voided.modifiedCount} invoice(s) but generated none, which would leave this lease unbilled. The edit was rolled back; reconcile the lease's billing first.`
      );
    }

    result.invoicesGenerated = generation.invoicesGenerated;
    result.warnings.push(...generation.warnings);
  };

  if (session) {
    await run(session);
  } else {
    await withOptionalTransaction(run);
  }

  return result;
}
