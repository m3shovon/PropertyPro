import { ClientSession, Types } from "mongoose";
import {
  Document as DocumentModel,
  Invoice,
  Payment,
  SecurityDeposit,
} from "@/models";
import { PaymentStatus } from "@/types";
import { withOptionalTransaction } from "@/lib/optional-transaction";

/** Payment states in which no further money can arrive. */
const TERMINAL_PAYMENT_STATUSES = [
  PaymentStatus.CANCELLED,
  PaymentStatus.FAILED,
  PaymentStatus.REFUNDED,
];

/**
 * The one thing that still refuses deletion: a payment handed to a gateway but
 * not yet settled. It reads amountPaid 0, yet sweeping it hides the row its
 * own webhook looks up — a capture that lands moments later has nowhere to
 * post, so the tenant is charged and the ledger never learns about it. Unlike
 * settled history (which is soft-deleted with provenance and recoverable),
 * this loses money that hasn't arrived yet.
 */
const PAYMENT_MID_FLIGHT = [
  {
    status: { $nin: TERMINAL_PAYMENT_STATUSES },
    $or: [
      { stripePaymentIntentId: { $ne: null, $exists: true } },
      { paystackReference: { $ne: null, $exists: true } },
      { paypalOrderId: { $ne: null, $exists: true } },
      { razorpayOrderId: { $ne: null, $exists: true } },
    ],
  },
];

export interface LeaseDeletionBlocker {
  kind: "invoice" | "payment" | "deposit" | "refund";
  count: number;
  description: string;
}

export interface LeaseFinancialCascadeResult {
  invoices: number;
  payments: number;
  deposits: number;
  documents: number;
}

/**
 * Report what refuses to let this lease be deleted, or an empty list.
 *
 * Deliberately minimal: deleting an ended lease is an administrative decision,
 * and its settled financial history is soft-deleted WITH the lease (provenance
 * stamped, recoverable), not silently lost. The only hard blocker is a payment
 * still mid-flight at a gateway — sweeping that row loses money that has not
 * arrived yet, which no amount of admin intent can make safe.
 */
export async function getLeaseDeletionBlockers(
  leaseId: Types.ObjectId | string,
  session?: ClientSession
): Promise<LeaseDeletionBlocker[]> {
  // Payment.leaseId is optional, so a payment reconciled straight against an
  // invoice can carry no lease reference at all. Reach those through the
  // lease's invoices instead of trusting the back-reference.
  const invoiceIds: Types.ObjectId[] = await Invoice.distinct("_id", {
    leaseId,
  }).session(session ?? null);
  const paymentLink =
    invoiceIds.length > 0
      ? [
          { leaseId },
          { invoiceId: { $in: invoiceIds } },
          { "allocations.invoiceId": { $in: invoiceIds } },
        ]
      : [{ leaseId }];

  const midFlightPayments = await Payment.countDocuments({
    deletedAt: null,
    $and: [{ $or: paymentLink }, { $or: PAYMENT_MID_FLIGHT }],
  }).session(session ?? null);

  const blockers: LeaseDeletionBlocker[] = [];
  if (midFlightPayments > 0) {
    blockers.push({
      kind: "payment",
      count: midFlightPayments,
      description: `${midFlightPayments} payment(s) still being processed by a payment gateway — wait for them to settle or cancel them first`,
    });
  }

  return blockers;
}

/**
 * Soft-delete the records that only exist because this lease did.
 *
 * Called after {@link getLeaseDeletionBlockers} has confirmed no payment is
 * mid-flight at a gateway. Everything swept here — invoices, settled payments,
 * the deposit, documents — uses the same `deletedAt` convention as the lease
 * itself, which keeps the rows recoverable (with provenance stamps) and —
 * importantly for SecurityDeposit — releases the partial unique index on
 * `leaseId`.
 */
export async function softDeleteLeaseFinancialRecords(
  leaseId: Types.ObjectId | string,
  deletedAt: Date,
  session?: ClientSession
): Promise<LeaseFinancialCascadeResult> {
  const options = session ? { session } : {};
  // Same provenance stamp on every collection. Without it a swept row shows
  // only a deletedAt timestamp, and nobody auditing a missing deposit or
  // payment months later can tell it was removed as part of a lease deletion
  // rather than deleted on its own.
  const provenance = {
    deletedAt,
    "metadata.deletedWithLease": String(leaseId),
    "metadata.deletedWithLeaseAt": deletedAt,
  };

  // Same reach as the blocker: a receipt allocated straight to one of this
  // lease's invoices may carry no leaseId, and leaving it behind pointing at a
  // deleted invoice is what reclassifies a held deposit as revenue.
  const invoiceIds = await Invoice.distinct("_id", { leaseId }).session(
    session ?? null
  );
  const paymentFilter =
    invoiceIds.length > 0
      ? {
          deletedAt: null,
          $or: [
            { leaseId },
            { invoiceId: { $in: invoiceIds } },
            { "allocations.invoiceId": { $in: invoiceIds } },
          ],
        }
      : { leaseId, deletedAt: null };

  const [invoices, payments, deposits, documents] = await Promise.all([
    Invoice.updateMany({ leaseId, deletedAt: null }, { $set: provenance }, options),
    Payment.updateMany(paymentFilter, { $set: provenance }, options),
    SecurityDeposit.updateMany(
      { leaseId, deletedAt: null },
      { $set: provenance },
      options
    ),
    DocumentModel.updateMany(
      { leaseId, deletedAt: null },
      { $set: provenance },
      options
    ),
  ]);

  return {
    invoices: invoices.modifiedCount ?? 0,
    payments: payments.modifiedCount ?? 0,
    deposits: deposits.modifiedCount ?? 0,
    documents: documents.modifiedCount ?? 0,
  };
}

/**
 * Delete a lease and everything that only existed because of it, as one unit.
 *
 * The lease is retired FIRST and the dependants follow, so that if the run is
 * interrupted — or transactions are unavailable and the fallback path is taken —
 * the surviving state is a deleted lease with some records still attached
 * (invisible, sweepable later) rather than a live lease whose invoices and
 * payments have silently vanished from under it.
 */
export async function deleteLeaseWithFinancialRecords(
  lease: { _id: Types.ObjectId | string; deletedAt?: Date | null; save: (options?: unknown) => Promise<unknown> },
  deletedAt: Date
): Promise<LeaseFinancialCascadeResult> {
  return withOptionalTransaction(async (session) => {
    // Re-check inside the transaction. The caller's gate ran before this point,
    // and a payment sent to a gateway in that window would otherwise be swept
    // by a decision made when it did not yet exist — the one case where this
    // sweep can destroy money that the guard was specifically built to protect.
    const blockers = await getLeaseDeletionBlockers(lease._id, session);
    if (blockers.length > 0) {
      throw new Error(
        `This lease cannot be deleted right now: ${blockers
          .map((blocker) => blocker.description)
          .join(", ")}. Nothing was removed.`
      );
    }

    if (session) (lease as { $session?: (s: ClientSession) => void }).$session?.(session);
    lease.deletedAt = deletedAt;
    await lease.save({ validateModifiedOnly: true, session });

    return softDeleteLeaseFinancialRecords(lease._id, deletedAt, session);
  });
}
