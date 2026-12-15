/**
 * PropertyPro - Payment/Invoice application service
 *
 * This service is intentionally thin. Cross-collection reads, relationship
 * validation, allocation ordering, and transaction/fallback behavior live in
 * the finance DAL so API, webhook, and background flows share one algorithm.
 */

import { ClientSession } from "mongoose";
import { Payment } from "@/models";
import {
  BillingDataMode,
  financeDAL,
  PaymentApplication,
} from "@/lib/dal";
import { withOptionalTransaction } from "@/lib/optional-transaction";
import {
  PaymentMethod,
  PaymentStatus,
  PaymentType,
} from "@/types";

export type { PaymentApplication } from "@/lib/dal";

export interface PaymentLinkingResult {
  success: boolean;
  paymentId: string;
  totalAmountApplied: number;
  applicationsApplied: PaymentApplication[];
  remainingPaymentAmount: number;
  errors: string[];
  dataMode: BillingDataMode;
  transactional?: boolean;
}

export class PaymentInvoiceLinkingService {
  /** Apply a received payment to canonical invoices, oldest due first. */
  async applyPaymentToInvoices(
    paymentId: string,
    tenantId: string,
    paymentAmount: number,
    leaseId?: string
  ): Promise<PaymentLinkingResult> {
    try {
      const allocation = await financeDAL.allocatePayment({
        paymentId,
        tenantId,
        leaseId,
        paymentAmount,
      });
      return this.successResult(allocation);
    } catch (error) {
      return this.failureResult(paymentAmount, paymentId, error);
    }
  }

  /** Apply a received payment to one explicitly selected invoice. */
  async applyPaymentToSingleInvoice(
    paymentId: string,
    invoiceId: string,
    amount: number
  ): Promise<PaymentApplication> {
    const allocation = await financeDAL.allocatePayment({
      paymentId,
      invoiceId,
      paymentAmount: amount,
    });
    const application = allocation.applicationsApplied[0];
    if (!application) {
      throw new Error("Payment was not applied to the invoice");
    }
    return application;
  }

  /**
   * Read outstanding charges using the compatibility policy:
   * canonical Invoice records first; legacy Payment obligations only when the
   * requested scope contains no canonical invoices.
   */
  async getPaymentAllocation(
    tenantId: string,
    leaseId?: string
  ): Promise<{
    dataMode: BillingDataMode;
    fallbackUsed: boolean;
    totalOutstanding: number;
    invoices: Array<{
      invoiceId: string;
      invoiceNumber: string;
      dueDate: Date;
      totalAmount: number;
      amountPaid: number;
      balanceRemaining: number;
      status: string;
      daysOverdue: number;
      dataMode: BillingDataMode;
    }>;
  }> {
    const allocation = await financeDAL.getOutstandingCharges(
      tenantId,
      leaseId
    );
    return {
      dataMode: allocation.dataMode,
      fallbackUsed: allocation.dataMode === "legacy_payment",
      totalOutstanding: allocation.charges.reduce(
        (sum, charge) => sum + charge.balanceRemaining,
        0
      ),
      invoices: allocation.charges,
    };
  }

  /**
   * Record money received and allocate it in one transaction when available.
   * On standalone MongoDB the optional-transaction helper retries without a
   * session, while the DAL supplies compare-and-set and compensation guards.
   */
  async recordManualPayment(data: {
    tenantId: string;
    leaseId?: string;
    amount: number;
    paymentMethod: string;
    paymentDate: Date;
    transactionId?: string;
    notes?: string;
    specificInvoiceId?: string;
  }): Promise<PaymentLinkingResult> {
    let createdPaymentId: string | undefined;

    try {
      const allocation = await withOptionalTransaction(
        async (session?: ClientSession) => {
          try {
            const context = await financeDAL.resolvePaymentContext(
              {
                tenantId: data.tenantId,
                leaseId: data.leaseId,
                invoiceId: data.specificInvoiceId,
              },
              { session }
            );
            const primaryInvoiceId = data.specificInvoiceId
              ? data.specificInvoiceId
              : (
                  await financeDAL.getOutstandingCharges(
                    data.tenantId,
                    data.leaseId,
                    { session }
                  )
                ).charges.find(
                  (charge) => charge.dataMode === "invoice"
                )?.invoiceId;
            if (!primaryInvoiceId) {
              throw new Error(
                "No canonical outstanding invoice found; legacy obligations are read-only until migrated"
              );
            }
            const payment = new Payment({
              tenantId: context.tenantId,
              propertyId: context.propertyId,
              leaseId: context.leaseId,
              invoiceId: primaryInvoiceId,
              amount: data.amount,
              amountPaid: data.amount,
              // A new Payment is money received, not a second rent obligation.
              // INVOICE also avoids the legacy rent-obligation uniqueness key.
              type: PaymentType.INVOICE,
              status: PaymentStatus.PAID,
              paymentMethod: data.paymentMethod as PaymentMethod,
              dueDate: data.paymentDate,
              notes: data.notes,
            });
            await payment.save({ session: session ?? undefined });
            const effectivePaidDate =
              data.paymentDate < payment.createdAt
                ? payment.createdAt
                : data.paymentDate;
            payment.paidDate = effectivePaidDate;
            payment.paymentHistory = [
              {
                amount: data.amount,
                paymentMethod: data.paymentMethod as PaymentMethod,
                paidDate: effectivePaidDate,
                transactionId: data.transactionId?.trim() || undefined,
                notes: data.notes,
              },
            ];
            await payment.save({ session: session ?? undefined });
            createdPaymentId = String(payment._id);

            return await financeDAL.allocatePayment(
              {
                paymentId: createdPaymentId,
                tenantId: data.tenantId,
                leaseId: data.leaseId,
                invoiceId: data.specificInvoiceId,
                paymentAmount: data.amount,
              },
              { session, useTransaction: false }
            );
          } catch (error) {
            // Transactions roll back the insert. Standalone mode retains a
            // failed audit record but excludes it from revenue and allocations.
            if (!session && createdPaymentId) {
              await Payment.updateOne(
                { _id: createdPaymentId },
                {
                  $set: {
                    status: PaymentStatus.FAILED,
                    notes:
                      `${data.notes ?? ""} [reverted: invoice application failed]`.trim(),
                  },
                }
              ).catch(() => undefined);
            }
            throw error;
          }
        }
      );

      return this.successResult(allocation);
    } catch (error) {
      return this.failureResult(data.amount, "", error);
    }
  }

  /** Reverse every recorded allocation and mark the receipt refunded. */
  async reversePaymentApplication(paymentId: string): Promise<{
    success: boolean;
    reversedAmount: number;
    affectedInvoices: string[];
    errors: string[];
    transactional?: boolean;
  }> {
    try {
      const reversal = await financeDAL.reversePayment(paymentId);
      return {
        success: reversal.affectedInvoices.length > 0,
        reversedAmount: reversal.reversedAmount,
        affectedInvoices: reversal.affectedInvoices,
        errors: [],
        transactional: reversal.transactional,
      };
    } catch (error) {
      return {
        success: false,
        reversedAmount: 0,
        affectedInvoices: [],
        errors: [this.errorMessage(error)],
      };
    }
  }

  private successResult(allocation: {
    paymentId: string;
    totalAmountApplied: number;
    applicationsApplied: PaymentApplication[];
    remainingPaymentAmount: number;
    transactional: boolean;
  }): PaymentLinkingResult {
    return {
      success: allocation.totalAmountApplied > 0,
      paymentId: allocation.paymentId,
      totalAmountApplied: allocation.totalAmountApplied,
      applicationsApplied: allocation.applicationsApplied,
      remainingPaymentAmount: allocation.remainingPaymentAmount,
      errors: [],
      dataMode: "invoice",
      transactional: allocation.transactional,
    };
  }

  private failureResult(
    paymentAmount: number,
    paymentId: string,
    error: unknown
  ): PaymentLinkingResult {
    return {
      success: false,
      paymentId,
      totalAmountApplied: 0,
      applicationsApplied: [],
      remainingPaymentAmount: paymentAmount,
      errors: [this.errorMessage(error)],
      dataMode: "invoice",
    };
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}

export const paymentInvoiceLinkingService =
  new PaymentInvoiceLinkingService();
