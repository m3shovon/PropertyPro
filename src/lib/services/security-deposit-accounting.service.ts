import { ClientSession, Types } from "mongoose";
import Invoice from "@/models/Invoice";
import SecurityDeposit, {
  ensureSecurityDepositIndexes,
} from "@/models/SecurityDeposit";
import type { IPaymentRefund } from "@/models/PaymentRefund";
import { InvoiceStatus, InvoiceType, SecurityDepositStatus } from "@/types";
import {
  depositMoney,
  securityDepositAvailableRefund,
  securityDepositCollectionStatus,
  securityDepositSettlementStatus,
} from "@/lib/security-deposits/accounting";

type SessionOptions = { session?: ClientSession };

const TERMINAL_DEPOSIT_STATUSES = new Set<string>([
  SecurityDepositStatus.PARTIALLY_REFUNDED,
  SecurityDepositStatus.FULLY_REFUNDED,
  SecurityDepositStatus.FORFEITED,
]);

const CASH_RETURN_STATUSES = new Set<string>([
  SecurityDepositStatus.PARTIALLY_REFUNDED,
  SecurityDepositStatus.FULLY_REFUNDED,
]);

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class SecurityDepositAccountingService {
  async ensureTrackerForLease(leaseId: string, options: SessionOptions = {}) {
    if (!Types.ObjectId.isValid(leaseId)) {
      throw new Error("Invalid lease ID");
    }
    if (!options.session) await ensureSecurityDepositIndexes();

    const invoice = await Invoice.findOne({
      leaseId: new Types.ObjectId(leaseId),
      category: InvoiceType.SECURITY_DEPOSIT,
      status: { $ne: InvoiceStatus.CANCELLED },
      deletedAt: null,
    })
      .sort({ createdAt: 1 })
      .session(options.session ?? null);
    if (!invoice) {
      throw new Error(
        "This lease has no canonical security-deposit invoice; reconcile billing before creating a liability record",
      );
    }
    return this.syncFromInvoice(String(invoice._id), undefined, options);
  }

  async syncFromInvoice(
    invoiceId: string,
    preferredPaymentId?: string,
    options: SessionOptions = {},
  ) {
    const invoice = await Invoice.findOne({
      _id: invoiceId,
      category: InvoiceType.SECURITY_DEPOSIT,
      deletedAt: null,
    })
      .session(options.session ?? null)
      .lean();
    if (!invoice) return null;
    if (!invoice.leaseId || !invoice.unitId) {
      throw new Error(
        "Security-deposit invoice is missing lease or unit context",
      );
    }

    const existing = await SecurityDeposit.findOne({
      leaseId: invoice.leaseId,
      deletedAt: null,
    }).session(options.session ?? null);

    const amount = depositMoney(invoice.totalAmount);
    const collectedAmount = Math.min(amount, depositMoney(invoice.amountPaid));
    const paymentIds = (invoice.paymentIds ?? []).map(
      (id) => new Types.ObjectId(String(id)),
    );
    const preferred =
      preferredPaymentId &&
      paymentIds.some((id) => String(id) === preferredPaymentId)
        ? new Types.ObjectId(preferredPaymentId)
        : paymentIds.at(-1);

    if (!existing) {
      try {
        return await SecurityDeposit.create(
          [
            {
              leaseId: invoice.leaseId,
              tenantId: invoice.tenantId,
              propertyId: invoice.propertyId,
              unitId: invoice.unitId,
              invoiceId: invoice._id,
              amount,
              collectedAmount,
              status: securityDepositCollectionStatus(amount, collectedAmount),
              collectionPaymentIds: paymentIds,
              collectedPaymentId: preferred,
              collectedDate:
                collectedAmount > 0
                  ? (invoice.lastPaymentDate ?? new Date())
                  : undefined,
              accountingSyncStatus: "synced",
              lastAccountingSyncAt: new Date(),
            },
          ],
          { session: options.session },
        ).then((documents) => documents[0]);
      } catch (error) {
        if ((error as { code?: number })?.code !== 11000) throw error;
        const raced = await SecurityDeposit.findOne({
          leaseId: invoice.leaseId,
          deletedAt: null,
        }).session(options.session ?? null);
        if (!raced) throw error;
        return raced;
      }
    }

    if (
      String(existing.tenantId) !== String(invoice.tenantId) ||
      String(existing.propertyId) !== String(invoice.propertyId) ||
      String(existing.unitId) !== String(invoice.unitId)
    ) {
      throw new Error("Deposit tracker relationships do not match its invoice");
    }
    if (
      depositMoney(existing.amount) !== amount &&
      (depositMoney(existing.collectedAmount) > 0 ||
        TERMINAL_DEPOSIT_STATUSES.has(existing.status))
    ) {
      throw new Error(
        "Collected deposit amount differs from its canonical invoice",
      );
    }

    existing.invoiceId = invoice._id;
    existing.amount = amount;
    existing.collectedAmount = collectedAmount;
    existing.collectionPaymentIds = paymentIds;
    existing.collectedPaymentId = preferred;
    if (collectedAmount > 0) {
      existing.collectedDate =
        invoice.lastPaymentDate ?? existing.collectedDate;
    } else {
      existing.collectedDate = undefined;
    }
    if (!TERMINAL_DEPOSIT_STATUSES.has(existing.status)) {
      existing.status = securityDepositCollectionStatus(
        amount,
        collectedAmount,
      );
    }
    const missingRefundMovement =
      CASH_RETURN_STATUSES.has(existing.status) && !existing.refundId;
    existing.accountingSyncStatus = missingRefundMovement
      ? "reconciliation_required"
      : "synced";
    existing.accountingSyncError = missingRefundMovement
      ? "Legacy deposit is marked refunded without an auditable PaymentRefund cash movement"
      : undefined;
    existing.lastAccountingSyncAt = new Date();
    return existing.save({ session: options.session });
  }

  async markReconciliationRequired(
    invoiceId: string,
    error: unknown,
    options: SessionOptions = {},
  ): Promise<void> {
    const invoice = await Invoice.findById(invoiceId)
      .select("leaseId")
      .session(options.session ?? null)
      .lean();
    if (!invoice?.leaseId) return;
    await SecurityDeposit.updateOne(
      { leaseId: invoice.leaseId, deletedAt: null },
      {
        $set: {
          accountingSyncStatus: "reconciliation_required",
          accountingSyncError: message(error).slice(0, 1000),
          lastAccountingSyncAt: new Date(),
        },
      },
      { session: options.session },
    ).catch(() => undefined);
  }

  async finalizeRefundMovement(refund: IPaymentRefund) {
    if (!refund.securityDepositId) {
      throw new Error(
        "Security-deposit refund is missing its liability record",
      );
    }
    const deposit = await SecurityDeposit.findOne({
      _id: refund.securityDepositId,
      deletedAt: null,
    });
    if (!deposit) throw new Error("Security deposit not found during refund");
    if (deposit.refundId && String(deposit.refundId) === String(refund._id)) {
      return deposit;
    }
    if (deposit.status !== SecurityDepositStatus.COLLECTED) {
      throw new Error("Only a fully collected deposit can be returned");
    }

    const deductions = depositMoney(
      deposit.deductions.reduce((sum, item) => sum + item.amount, 0),
    );
    const available = securityDepositAvailableRefund({
      collectedAmount: deposit.collectedAmount,
      totalDeductions: deductions,
      refundAmount: deposit.refundAmount,
    });
    if (available !== depositMoney(refund.amount)) {
      throw new Error(
        `Refund movement amount (${refund.amount}) does not settle the available deposit liability (${available})`,
      );
    }

    deposit.refundAmount = depositMoney(refund.amount);
    deposit.status = securityDepositSettlementStatus({
      collectedAmount: deposit.collectedAmount,
      totalDeductions: deductions,
      refundAmount: deposit.refundAmount,
    });
    deposit.refundDate = refund.completedAt ?? new Date();
    deposit.refundMethod = refund.returnMethod ?? refund.provider;
    deposit.refundNotes = refund.reason;
    deposit.refundId = refund._id;
    deposit.accountingSyncStatus = "synced";
    deposit.accountingSyncError = undefined;
    deposit.lastAccountingSyncAt = new Date();
    return deposit.save();
  }

  async finalizeForfeiture(depositId: string, notes?: string) {
    const deposit = await SecurityDeposit.findOne({
      _id: depositId,
      deletedAt: null,
    });
    if (!deposit) throw new Error("Security deposit not found");
    if (deposit.status !== SecurityDepositStatus.COLLECTED) {
      throw new Error("Only a collected deposit can be forfeited");
    }
    const deductions = depositMoney(
      deposit.deductions.reduce((sum, item) => sum + item.amount, 0),
    );
    const available = securityDepositAvailableRefund({
      collectedAmount: deposit.collectedAmount,
      totalDeductions: deductions,
    });
    if (available !== 0 || deductions < deposit.collectedAmount) {
      throw new Error("A cash refund is still due for this deposit");
    }
    deposit.status = SecurityDepositStatus.FORFEITED;
    deposit.refundAmount = 0;
    deposit.refundDate = new Date();
    if (notes) deposit.refundNotes = notes;
    return deposit.save();
  }
}

export const securityDepositAccountingService =
  new SecurityDepositAccountingService();
