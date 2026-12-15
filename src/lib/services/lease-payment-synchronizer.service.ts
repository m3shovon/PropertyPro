/**
 * PropertyPro - Lease Payment Synchronizer Service
 * Centralized service for maintaining data consistency between Lease and Payment collections
 * Implements atomic operations, race condition protection, and comprehensive validation
 */

import mongoose from "mongoose";
import { PaymentStatus, LeaseStatus } from "@/types";
import { paymentService } from "./payment.service";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import { BillingSummary, financeDAL } from "@/lib/dal";

export interface SyncOptions {
  session?: mongoose.ClientSession;
  skipValidation?: boolean;
  forceSync?: boolean;
}

export interface SyncResult {
  success: boolean;
  leaseUpdated: boolean;
  paymentsUpdated: number;
  errors: string[];
  warnings: string[];
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  inconsistencies: Array<{
    type: string;
    description: string;
    severity: "error" | "warning";
  }>;
}

export class LeasePaymentSynchronizer {
  private static instance: LeasePaymentSynchronizer;
  private syncInProgress = new Set<string>();

  constructor() {
    if (LeasePaymentSynchronizer.instance) {
      return LeasePaymentSynchronizer.instance;
    }
    LeasePaymentSynchronizer.instance = this;
  }

  /**
   * Main synchronization method with atomic operations and race condition protection
   */
  async syncLeaseWithPayments(
    leaseId: string,
    options: SyncOptions = {}
  ): Promise<SyncResult> {
    const result: SyncResult = {
      success: false,
      leaseUpdated: false,
      paymentsUpdated: 0,
      errors: [],
      warnings: [],
    };

    // Prevent concurrent synchronization for the same lease (within a process)
    if (this.syncInProgress.has(leaseId)) {
      result.warnings.push(
        "Synchronization already in progress for this lease"
      );
      return result;
    }

    this.syncInProgress.add(leaseId);

    // Core mutation logic. Runnable with or without a transaction session so it
    // works on both replica sets (atomic) and standalone MongoDB (best-effort).
    const runSync = async (session?: mongoose.ClientSession) => {
      // Reset accumulators so a transaction retry does not double-count
      result.paymentsUpdated = 0;
      result.leaseUpdated = false;

      // Validate data consistency first
      if (!options.skipValidation) {
        const validation = await this.validateLeasePaymentConsistency(leaseId, {
          session,
        });
        if (!validation.isValid && !options.forceSync) {
          result.errors.push(...validation.errors);
          throw new Error("Validation failed - use forceSync to override");
        }
        result.warnings.push(...validation.warnings);
      }

      const lease = await mongoose
        .model("Lease")
        .findById(leaseId)
        .session(session || null);
      if (!lease) {
        throw new Error("Lease not found");
      }

      const payments = await mongoose
        .model("Payment")
        .find({ leaseId, deletedAt: null })
        .session(session || null);

      // The DAL enforces one charge source per lease: Invoice is canonical;
      // legacy Payment obligations are a read fallback only when the lease has
      // no canonical invoices. The two data models are never summed together.
      const billingSummary = await financeDAL.getLeaseBillingSummary(leaseId, {
        session,
      });
      if (billingSummary.fallbackUsed) {
        result.warnings.push(
          "Legacy payment-obligation fallback used because this lease has no canonical invoices"
        );
      }

      // Update lease payment status based on the selected charge source.
      const leaseUpdates = this.calculateLeaseUpdates(lease, billingSummary);
      if (Object.keys(leaseUpdates).length > 0) {
        await mongoose.model("Lease").findByIdAndUpdate(leaseId, leaseUpdates, {
          session: session || undefined,
          new: true,
        });
        result.leaseUpdated = true;
      }

      // Pending/overdue Payment status mutations belong to the legacy
      // obligation model. In invoice mode Payment records are receipts, so
      // charge lifecycle updates must not mutate them.
      const paymentUpdates =
        billingSummary.dataMode === "legacy_payment"
          ? await this.calculatePaymentUpdates(lease, payments)
          : [];
      for (const update of paymentUpdates) {
        await mongoose
          .model("Payment")
          .findByIdAndUpdate(update.paymentId, update.updates, {
            session: session || undefined,
          });
        result.paymentsUpdated++;
      }

      // Mark all payments as synced
      await mongoose
        .model("Payment")
        .updateMany(
          { leaseId, deletedAt: null },
          { syncStatus: "synced", lastSyncedAt: new Date() },
          { session: session || undefined }
        );
    };

    try {
      if (options.session) {
        // Caller already owns a session/transaction; run inside it.
        await runSync(options.session);
      } else {
        // Use the shared transaction policy. Standalone MongoDB remains
        // supported through its explicit best-effort fallback.
        await withOptionalTransaction(runSync, {
          onFallback: () => {
            result.warnings.push(
              "Transactions unavailable; ran best-effort non-atomic sync"
            );
          },
        });
      }

      result.success = true;
    } catch (error) {
      result.errors.push(
        error instanceof Error ? error.message : "Unknown error"
      );
    } finally {
      this.syncInProgress.delete(leaseId);
    }

    return result;
  }

  /**
   * Detect the "transactions require a replica set" class of errors so we can
   * gracefully fall back to a non-transactional sync on standalone MongoDB.
   */
  private isTransactionUnsupported(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as any)?.code;
    return (
      code === 20 ||
      code === 40415 ||
      /Transaction numbers are only allowed/i.test(message) ||
      /replica set/i.test(message) ||
      /transactions are not supported/i.test(message) ||
      /Transactions are not supported/i.test(message)
    );
  }

  /**
   * Comprehensive validation of lease-payment consistency
   */
  async validateLeasePaymentConsistency(
    leaseId: string,
    options: { session?: mongoose.ClientSession } = {}
  ): Promise<ValidationResult> {
    const result: ValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      inconsistencies: [],
    };

    try {
      const lease = await mongoose
        .model("Lease")
        .findById(leaseId)
        .session(options.session || null);

      if (!lease) {
        result.errors.push("Lease not found");
        result.isValid = false;
        return result;
      }

      const payments = await mongoose
        .model("Payment")
        .find({ leaseId, deletedAt: null })
        .session(options.session || null);

      // #6: a Payment now records MONEY RECEIVED, not an obligation, so the
      // obligation-era invariants no longer hold:
      //
      //  - Its dueDate is often the date the money arrived (see
      //    recordManualPayment), which can legitimately fall outside the lease
      //    period — e.g. a final balance settled after move-out. This used to be
      //    a hard error that failed the whole sync; it is now only a warning.
      //  - A rent payment's amount no longer has to equal the lease rent, since
      //    partial payments and combined settlements are normal. That check is
      //    gone entirely.
      for (const payment of payments) {
        if (
          payment.dueDate < lease.startDate ||
          payment.dueDate > lease.endDate
        ) {
          result.inconsistencies.push({
            type: "date_range",
            description: `Payment ${payment._id} dated ${payment.dueDate} falls outside the lease period`,
            severity: "warning",
          });
        }
      }

      // Validate no orphaned payments
      const orphanedPayments = payments.filter(
        (p) =>
          !p.tenantId.equals(lease.tenantId) ||
          !p.propertyId.equals(lease.propertyId)
      );

      if (orphanedPayments.length > 0) {
        result.inconsistencies.push({
          type: "orphaned_payments",
          description: `Found ${orphanedPayments.length} payments with mismatched tenant/property references`,
          severity: "error",
        });
        result.isValid = false;
      }

      // Validate payment status consistency
      if (
        lease.status === LeaseStatus.TERMINATED ||
        lease.status === LeaseStatus.EXPIRED
      ) {
        const activePendingPayments = payments.filter(
          (p) => p.status === PaymentStatus.PENDING && p.dueDate > new Date()
        );

        if (activePendingPayments.length > 0) {
          result.inconsistencies.push({
            type: "status_inconsistency",
            description: `Found ${activePendingPayments.length} pending future payments for ${lease.status} lease`,
            severity: "warning",
          });
        }
      }

      // Collect all errors and warnings
      result.errors = result.inconsistencies
        .filter((i) => i.severity === "error")
        .map((i) => i.description);

      result.warnings = result.inconsistencies
        .filter((i) => i.severity === "warning")
        .map((i) => i.description);
    } catch (error) {
      // A transactions-unsupported error must propagate, not be captured as a
      // validation failure. This method runs inside syncLeaseWithPayments'
      // transaction attempt; if it's swallowed here, the outer
      // isTransactionUnsupported() fallback never fires and the entire sync
      // fails on standalone MongoDB instead of retrying without a session.
      if (this.isTransactionUnsupported(error)) {
        throw error;
      }
      result.errors.push(
        error instanceof Error ? error.message : "Validation failed"
      );
      result.isValid = false;
    }

    return result;
  }

  /**
   * Derive lease.paymentStatus ("current" | "pending" | "overdue") from the
   * lease's invoice summary.
   *
   * "current" means up to date on everything billed SO FAR — not that every
   * future month is prepaid (a normally-scheduled lease never is, so under the
   * old payment-obligation rule it could never reach "current").
   */
  private calculateLeaseUpdates(
    lease: any,
    invoiceSummary: BillingSummary
  ) {
    const updates: any = {};

    let paymentStatus: "current" | "pending" | "overdue";
    if (invoiceSummary.overdueCount > 0) {
      paymentStatus = "overdue";
    } else if (invoiceSummary.dueCount > 0) {
      paymentStatus = "current";
    } else {
      // Nothing has come due yet — a brand-new lease's invoice schedule.
      paymentStatus = "pending";
    }

    if (lease.paymentStatus !== paymentStatus) {
      updates.paymentStatus = paymentStatus;
    }

    return updates;
  }

  /**
   * Calculate payment updates based on lease status and current date
   */
  private async calculatePaymentUpdates(lease: any, payments: any[]) {
    const updates: Array<{ paymentId: string; updates: any }> = [];
    const now = new Date();

    for (const payment of payments) {
      const paymentUpdates: any = {};

      // Flip past-due unpaid payments to overdue
      if (
        [PaymentStatus.PENDING, PaymentStatus.PARTIAL].includes(
          payment.status
        ) &&
        payment.dueDate < now &&
        payment.amount > (payment.amountPaid || 0)
      ) {
        paymentUpdates.status = PaymentStatus.OVERDUE;
      }

      // Cancel not-yet-due unpaid payments for terminated/expired leases
      if (
        (lease.status === LeaseStatus.TERMINATED ||
          lease.status === LeaseStatus.EXPIRED) &&
        payment.status === PaymentStatus.PENDING &&
        payment.dueDate > now
      ) {
        paymentUpdates.status = PaymentStatus.CANCELLED;
        paymentUpdates.notes = `Cancelled due to lease ${lease.status.toLowerCase()}`;
      }

      if (Object.keys(paymentUpdates).length > 0) {
        updates.push({
          paymentId: payment._id.toString(),
          updates: paymentUpdates,
        });
      }
    }

    return updates;
  }

  /**
   * Process payment with automatic lease synchronization
   */
  async processPaymentWithSync(
    paymentId: string,
    paymentData: any,
    options: SyncOptions = {}
  ) {
    const run = async (session?: mongoose.ClientSession) => {
      // Process the payment
      const payment = await paymentService.processPayment(
        paymentId,
        paymentData,
        { session }
      );

      // Invoice-only payments have no lease to sync. Skip lease synchronization
      // rather than dereferencing a missing leaseId (which would throw).
      if (!payment.leaseId) {
        const syncResult: SyncResult = {
          success: true,
          leaseUpdated: false,
          paymentsUpdated: 0,
          errors: [],
          warnings: ["No lease associated with payment; sync skipped"],
        };
        return { payment, syncResult };
      }

      // Sync the lease
      const syncResult = await this.syncLeaseWithPayments(
        payment.leaseId.toString(),
        {
          session,
          skipValidation: false,
        }
      );

      if (!syncResult.success) {
        throw new Error(
          `Payment processed but sync failed: ${syncResult.errors.join(", ")}`
        );
      }

      return { payment, syncResult };
    };

    // Use a caller-provided session/transaction if present; otherwise run
    // atomically when supported and fall back to non-transactional on
    // standalone MongoDB.
    if (options.session) {
      return run(options.session);
    }
    return withOptionalTransaction(run);
  }

  /**
   * Monitor and detect synchronization failures
   */
  async detectSyncFailures(): Promise<
    Array<{ leaseId: string; issues: string[] }>
  > {
    const failures: Array<{ leaseId: string; issues: string[] }> = [];

    try {
      // Find payments with pending sync status
      const unsyncedPayments = await mongoose
        .model("Payment")
        .find({ syncStatus: "pending", deletedAt: null })
        .distinct("leaseId");

      for (const leaseId of unsyncedPayments) {
        const validation = await this.validateLeasePaymentConsistency(leaseId);
        if (!validation.isValid) {
          failures.push({
            leaseId: leaseId.toString(),
            issues: validation.errors,
          });
        }
      }
    } catch {
      // Silently handle detection errors
    }

    return failures;
  }
}

// Export singleton instance
export const leasePaymentSynchronizer = new LeasePaymentSynchronizer();
