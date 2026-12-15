/**
 * PropertyPro - Migrate standalone Payment obligations -> Invoice charges (#6)
 *
 * Background: the app used to bill a lease two ways — Invoice docs, and
 * "standalone Payment obligations" (a Payment with no invoiceId that IS the
 * charge). The obligation paradigm has been retired: the Invoice is now the only
 * charge, and a Payment only records money received.
 *
 * This script converts any lease still billed by standalone obligations into
 * invoices, so no lease loses its billing when the obligation services are gone.
 *
 * For each standalone obligation (type rent / security_deposit, invoiceId unset,
 * not already voided):
 *   - Create an Invoice mirroring the charge (same amount, dueDate, category).
 *   - If money was ALREADY RECEIVED on it (PAID/PARTIAL, amountPaid > 0), the
 *     new invoice records that payment (amountPaid + paymentIds) and the Payment
 *     is re-pointed at it (invoiceId + allocation). The money is preserved and
 *     the Payment survives as the money-received record.
 *   - If nothing was collected (PENDING/OVERDUE, amountPaid = 0), the Invoice
 *     becomes the charge and the now-duplicate obligation Payment is CANCELLED.
 *
 * Never deletes anything. Idempotent: an obligation whose period is already
 * invoiced is skipped, and a converted Payment carries invoiceId so it is no
 * longer "standalone".
 *
 * Usage:
 *   # Dry run (default) — reports what WOULD change, writes nothing:
 *   pnpm tsx src/scripts/migrate-obligations-to-invoices.ts
 *
 *   # Apply:
 *   MIGRATE_APPLY=1 pnpm tsx src/scripts/migrate-obligations-to-invoices.ts
 *
 * Run this BEFORE relying on invoice-only billing for historical leases. The
 * existing reconcile-data-integrity.ts `doublebill` pass then cleans up any
 * remaining overlap.
 */

import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

import mongoose from "mongoose";
import "@/models";
import { PaymentStatus, PaymentType, InvoiceType } from "@/types";

const APPLY = process.env.MIGRATE_APPLY === "1";

const log = (message: string) => console.log(`[migrate] ${message}`);

// A standalone obligation is only "live" if it has not already been voided.
const VOIDED = [
  PaymentStatus.CANCELLED,
  PaymentStatus.FAILED,
  PaymentStatus.REFUNDED,
];

const CHARGES: Array<{
  label: string;
  paymentType: PaymentType;
  invoiceCategory: InvoiceType;
  description: string;
  /** Invoice-number prefix. "SD" matters: Payment.ts detects security-deposit
   *  invoices via invoiceNumber.startsWith("SD-"). */
  prefix: string;
}> = [
  {
    label: "rent",
    paymentType: PaymentType.RENT,
    invoiceCategory: InvoiceType.RENT,
    description: "Monthly Rent",
    prefix: "RENT",
  },
  {
    label: "security-deposit",
    paymentType: PaymentType.SECURITY_DEPOSIT,
    invoiceCategory: InvoiceType.SECURITY_DEPOSIT,
    description: "Security Deposit",
    prefix: "SD",
  },
];

/**
 * Deterministic, unique invoice number derived from the source payment id.
 * Set explicitly because Mongoose runs `required` validation BEFORE the
 * pre('save') hook that would otherwise auto-generate it.
 */
function migratedInvoiceNumber(prefix: string, paymentId: unknown): string {
  return `${prefix}-MIG-${String(paymentId).slice(-10).toUpperCase()}`;
}

/** Same-calendar-day window, used to detect "this period is already invoiced". */
function dayWindow(date: Date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(date);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

/** Identifies one billing period for a lease: lease + charge type + calendar day. */
function periodKey(leaseId: unknown, category: string, dueDate: Date) {
  const d = new Date(dueDate);
  return `${String(leaseId)}|${category}|${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

async function migrate() {
  const Lease = mongoose.model("Lease");
  const Invoice = mongoose.model("Invoice");
  const Payment = mongoose.model("Payment");

  let invoicesCreated = 0;
  let paymentsRelinked = 0;
  let obligationsCancelled = 0;
  let duplicatesCancelled = 0;
  let duplicatesManual = 0;
  let skippedNoLease = 0;

  // Periods already represented by an invoice. Seeded from the DB per payment,
  // and ALSO updated as this run creates invoices — including in dry-run, so a
  // preview predicts the same skips/duplicate handling that APPLY will perform.
  const invoicedPeriods = new Set<string>();

  for (const charge of CHARGES) {
    // Standalone obligations: the Payment IS the charge (no invoiceId).
    const obligations: any[] = await Payment.find({
      type: charge.paymentType,
      invoiceId: null,
      leaseId: { $ne: null },
      status: { $nin: VOIDED },
      deletedAt: null,
    })
      .select("_id leaseId tenantId propertyId amount amountPaid status dueDate createdAt")
      .lean();

    if (obligations.length === 0) {
      log(`${charge.label}: no standalone obligations found`);
      continue;
    }

    log(`${charge.label}: ${obligations.length} standalone obligation(s) to consider`);

    for (const p of obligations) {
      const lease: any = await Lease.findById(p.leaseId)
        .select("_id unitId")
        .lean();
      if (!lease) {
        skippedNoLease++;
        log(
          `  SKIP payment ${p._id}: lease ${p.leaseId} not found (orphaned obligation)`
        );
        continue;
      }

      const dueDate = p.dueDate ? new Date(p.dueDate) : null;
      if (!dueDate || Number.isNaN(dueDate.getTime())) {
        log(`  SKIP payment ${p._id}: invalid dueDate`);
        continue;
      }

      const amount = p.amount || 0;
      // Status is the source of truth for money received: legacy PAID records
      // predate amountPaid normalization and can carry amountPaid = 0 (the
      // reconcile script's `payments` section exists to backfill exactly
      // this). Classifying on amountPaid alone would auto-cancel a PAID
      // obligation and re-bill money already received.
      const hasMoneyStatus =
        p.status === PaymentStatus.PAID || p.status === PaymentStatus.PARTIAL;
      const collected =
        p.status === PaymentStatus.PAID
          ? Math.max(p.amountPaid || 0, amount)
          : p.amountPaid || 0;

      // Is this billing period already represented by an invoice — one that
      // already existed, or one created earlier in THIS run?
      const key = periodKey(p.leaseId, charge.invoiceCategory, dueDate);
      const { start, end } = dayWindow(dueDate);
      const alreadyInvoiced =
        invoicedPeriods.has(key) ||
        Boolean(
          await Invoice.findOne({
            leaseId: p.leaseId,
            category: charge.invoiceCategory,
            dueDate: { $gte: start, $lte: end },
            deletedAt: null,
          })
            .select("_id")
            .lean()
        );

      if (alreadyInvoiced) {
        invoicedPeriods.add(key);

        // An invoice already carries this period's charge, so this obligation is
        // a DUPLICATE of it. Such duplicates exist because the old unique index
        // keyed on an exact dueDate timestamp, and the generator wrote dueDates
        // that differed by milliseconds.
        if (collected === 0 && !hasMoneyStatus) {
          duplicatesCancelled++;
          log(
            `  DUP payment ${p._id} (${p.status}, $0 collected, ${charge.label} due ${dueDate.toDateString()}): cancelling duplicate obligation — the invoice is the charge`
          );
          if (APPLY) {
            await Payment.updateOne(
              { _id: p._id },
              {
                $set: {
                  status: PaymentStatus.CANCELLED,
                  notes:
                    "Cancelled by migration: duplicate of the invoice already covering this period (#6 single billing paradigm)",
                  lastSyncedAt: new Date(),
                  syncStatus: "synced",
                },
              }
            );
          }
        } else {
          // Money is attached. Never silently void or re-link received funds:
          // linking would push invoice.amountPaid above totalAmount. Whether this
          // is a genuine second payment or a duplicate record is a human call.
          duplicatesManual++;
          log(
            `  MANUAL payment ${p._id} (${p.status}, $${collected}/${amount}, ${charge.label} due ${dueDate.toDateString()}): duplicates an invoiced period BUT has money attached — left untouched for manual reconciliation`
          );
        }
        continue;
      }

      // issueDate must be on or before dueDate (Invoice validator).
      const created = p.createdAt ? new Date(p.createdAt) : dueDate;
      const issueDate = created <= dueDate ? created : dueDate;

      log(
        `  payment ${p._id} (${p.status}, $${collected}/${amount}, due ${dueDate.toDateString()}) -> new ${charge.label} invoice` +
          (collected > 0
            ? " [money preserved: payment re-pointed at invoice]"
            : " [unpaid obligation cancelled]")
      );

      if (!APPLY) {
        // Record the invoice this run WOULD create, so subsequent duplicates in
        // the same period are previewed exactly as APPLY would handle them.
        invoicedPeriods.add(key);
        invoicesCreated++;
        if (collected > 0) paymentsRelinked++;
        else if (hasMoneyStatus) duplicatesManual++;
        else obligationsCancelled++;
        continue;
      }

      // Create the Invoice. Pre-save recomputes subtotal/totalAmount from the
      // line items, sets balanceRemaining = totalAmount - amountPaid, and derives
      // the status (PAID / PARTIAL / OVERDUE / ISSUED).
      const invoice = new Invoice({
        invoiceNumber: migratedInvoiceNumber(charge.prefix, p._id),
        tenantId: p.tenantId,
        propertyId: p.propertyId,
        leaseId: p.leaseId,
        unitId: lease.unitId,
        category: charge.invoiceCategory,
        issueDate,
        dueDate,
        subtotal: amount,
        totalAmount: amount,
        amountPaid: collected,
        paymentIds: collected > 0 ? [p._id] : [],
        lastPaymentDate: collected > 0 ? p.dueDate : undefined,
        lineItems: [
          {
            description: charge.description,
            amount,
            type: charge.invoiceCategory,
            quantity: 1,
            unitPrice: amount,
          },
        ],
        notes: `Migrated from standalone payment obligation ${p._id} (#6 single billing paradigm)`,
      });

      await invoice.save();
      invoicesCreated++;
      invoicedPeriods.add(key);

      if (collected > 0) {
        // Money already received: keep the Payment as the money-received record
        // and attach it to its new invoice. Bypass document hooks with
        // updateOne — the optimistic-lock version check and the post-save lease
        // re-sync would otherwise fire once per obligation. amountPaid is
        // backfilled for legacy PAID records so the receipt and its allocation
        // agree.
        await Payment.updateOne(
          { _id: p._id },
          {
            $set: {
              invoiceId: invoice._id,
              amountPaid: collected,
              lastSyncedAt: new Date(),
              syncStatus: "synced",
            },
            $push: { allocations: { invoiceId: invoice._id, amount: collected } },
          }
        );
        paymentsRelinked++;
      } else if (hasMoneyStatus) {
        // PARTIAL with no recorded amountPaid: money was received but the
        // amount is unknown — never guess, never void. Leave for manual
        // reconciliation (run the reconcile `payments` backfill first).
        duplicatesManual++;
        log(
          `  MANUAL payment ${p._id} (${p.status}, unknown collected amount): invoice ${invoice.invoiceNumber} created; re-link manually after backfilling amountPaid`
        );
      } else {
        // Nothing collected: the Invoice is now the charge, so void the
        // duplicate obligation rather than bill the tenant twice.
        await Payment.updateOne(
          { _id: p._id },
          {
            $set: {
              status: PaymentStatus.CANCELLED,
              notes: `Cancelled by migration: charge is now invoice ${invoice.invoiceNumber} (#6 single billing paradigm)`,
              lastSyncedAt: new Date(),
              syncStatus: "synced",
            },
          }
        );
        obligationsCancelled++;
      }
    }
  }

  log("");
  log(`invoices ${APPLY ? "created" : "would be created"}: ${invoicesCreated}`);
  log(
    `paid obligations ${APPLY ? "re-pointed at their invoice" : "would be re-pointed"} (money preserved): ${paymentsRelinked}`
  );
  log(
    `unpaid obligations ${APPLY ? "cancelled" : "would be cancelled"}: ${obligationsCancelled}`
  );
  log(
    `duplicate unpaid obligations ${APPLY ? "cancelled" : "would be cancelled"}: ${duplicatesCancelled}`
  );
  log(
    `duplicates WITH MONEY left for manual reconciliation: ${duplicatesManual}` +
      (duplicatesManual > 0
        ? "  <-- review these: they duplicate an invoiced period but hold received funds"
        : "")
  );
  log(`skipped (lease missing): ${skippedNoLease}`);
}

async function main() {
  console.log(
    `\nPropertyPro obligation -> invoice migration — mode: ${
      APPLY ? "APPLY (writing changes)" : "DRY RUN (no writes)"
    }\n`
  );

  const { default: connectDB } = await import("@/lib/mongodb");
  await connectDB();

  try {
    await migrate();
    console.log(
      `\nMigration ${APPLY ? "applied" : "preview"} complete.${
        APPLY
          ? " Now run reconcile-data-integrity.ts to clean up any remaining overlap."
          : " Re-run with MIGRATE_APPLY=1 to write these changes."
      }\n`
    );
  } finally {
    await (await import("@/lib/mongodb")).waitForDatabaseIndexes();
    await mongoose.connection.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("Migration failed:", error);
  process.exit(1);
});
