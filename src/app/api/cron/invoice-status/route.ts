/**
 * PropertyPro - Invoice Status Cron
 * Persists time-based invoice status transitions (SCHEDULED→ISSUED, →OVERDUE)
 * so reports and queries filtered by `status` stay accurate, then applies late
 * fees to the invoices that just became (or already were) overdue.
 *
 * Read paths overlay the effective status at request time; this cron keeps
 * the persisted field from drifting for batch filters and analytics.
 *
 * Pass `?dryRun=1` to preview the late fees without writing them.
 */

import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Invoice, Lease } from "@/models";
import { InvoiceStatus } from "@/types";
import { lateFeeAutomationService } from "@/lib/services/late-fee-automation.service";
import { leasePaymentSynchronizer } from "@/lib/services/lease-payment-synchronizer.service";
import { autoInvoiceGenerationService } from "@/lib/services/auto-invoice-generation.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    // Require the shared cron secret when configured. This endpoint mutates
    // data (status transitions and late fees), so it must not be publicly
    // triggerable. Mirrors the check-leases cron. Set CRON_SECRET in the
    // environment and send `Authorization: Bearer <secret>`.
    const secret = process.env.CRON_SECRET;
    if (!secret && process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { success: false, error: "CRON_SECRET is not configured" },
        { status: 503 }
      );
    }
    if (secret) {
      const auth = request.headers.get("authorization");
      if (auth !== `Bearer ${secret}`) {
        return NextResponse.json(
          { success: false, error: "Unauthorized" },
          { status: 401 }
        );
      }
    }

    await connectDB();
    const now = new Date();

    // SCHEDULED → ISSUED for invoices whose issueDate has arrived
    const issuedRes = await Invoice.updateMany(
      {
        status: InvoiceStatus.SCHEDULED,
        issueDate: { $lte: now },
        balanceRemaining: { $gt: 0 },
      },
      { $set: { status: InvoiceStatus.ISSUED, updatedAt: now } }
    );

    // Deliver invoices when their issue date arrives. Lease activation creates
    // the full schedule, so future invoices cannot be emailed at activation
    // time. The delivery service uses an atomic claim and persists emailSent,
    // making this safe across overlapping cron runs and retryable after failure.
    const deliverableInvoices = await Invoice.find({
      status: InvoiceStatus.ISSUED,
      issueDate: { $lte: now },
      balanceRemaining: { $gt: 0 },
      emailSent: { $ne: true },
      leaseId: { $ne: null },
      deletedAt: null,
    })
      .select("_id leaseId")
      .lean();
    const candidateLeaseIds = Array.from(
      new Set(deliverableInvoices.map((invoice) => String(invoice.leaseId)))
    );
    const autoEmailLeases = await Lease.find({
      _id: { $in: candidateLeaseIds },
      "terms.paymentConfig.autoEmailInvoices": true,
      deletedAt: null,
    })
      .select("_id")
      .lean();
    const autoEmailLeaseIds = new Set(
      autoEmailLeases.map((lease) => String(lease._id))
    );
    let invoicesEmailed = 0;
    const invoiceEmailErrors: string[] = [];
    for (const leaseId of autoEmailLeaseIds) {
      const invoiceIds = deliverableInvoices
        .filter((invoice) => String(invoice.leaseId) === leaseId)
        .map((invoice) => String(invoice._id));
      try {
        const delivery =
          await autoInvoiceGenerationService.emailInvoicesForLease(
            leaseId,
            invoiceIds
          );
        invoicesEmailed += delivery.sent;
        invoiceEmailErrors.push(...delivery.failures);
      } catch (deliveryError) {
        invoiceEmailErrors.push(
          `${leaseId}: ${
            deliveryError instanceof Error
              ? deliveryError.message
              : "invoice delivery failed"
          }`
        );
      }
    }

    // ISSUED/PARTIAL → OVERDUE for anything past due with a balance.
    // Collect the affected leases first: lease.paymentStatus is derived from
    // invoice state, and nothing else re-derives it on pure time passage (the
    // synchronizer otherwise only runs on payment activity or admin action).
    const overdueFilter = {
      status: { $in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIAL] },
      dueDate: { $lt: now },
      balanceRemaining: { $gt: 0 },
    };
    const overdueLeaseIds = await Invoice.distinct("leaseId", {
      ...overdueFilter,
      leaseId: { $ne: null },
    });
    const overdueRes = await Invoice.updateMany(overdueFilter, {
      $set: { status: InvoiceStatus.OVERDUE, updatedAt: now },
    });

    // Late fees, AFTER the OVERDUE flip above: addLateFee() derives its line-item
    // description from the `daysOverdue` virtual, which only computes once the
    // invoice is OVERDUE. Idempotent — at most one fee per invoice — and gated on
    // each lease opting in via terms.paymentConfig.lateFeeConfig.enabled.
    const dryRun =
      new URL(request.url).searchParams.get("dryRun") === "1";
    const lateFees = await lateFeeAutomationService.processLateFees({
      dryRun,
      now,
    });

    // Re-derive lease.paymentStatus for every lease whose invoices just aged
    // into OVERDUE. Per-lease failures are reported, not fatal — the flip
    // above already happened and the next run (or any payment) self-heals.
    let leasesSynced = 0;
    const leaseSyncErrors: string[] = [];
    for (const leaseId of overdueLeaseIds) {
      try {
        await leasePaymentSynchronizer.syncLeaseWithPayments(String(leaseId), {
          skipValidation: true,
        });
        leasesSynced++;
      } catch (syncError) {
        leaseSyncErrors.push(
          `${leaseId}: ${syncError instanceof Error ? syncError.message : "sync failed"}`
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: "Invoice status sync completed",
      data: {
        issued: issuedRes.modifiedCount,
        invoicesEmailed,
        invoiceEmailErrors,
        overdue: overdueRes.modifiedCount,
        leasesSynced,
        leaseSyncErrors,
        lateFees: {
          dryRun: lateFees.dryRun,
          considered: lateFees.totalProcessed,
          applied: lateFees.feesApplied,
          skipped: lateFees.skipped,
          totalFeeAmount: lateFees.totalFeeAmount,
          errors: lateFees.errors,
        },
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Unknown error";
    console.error("Error in invoice-status cron:", error);
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
