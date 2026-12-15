import Payment from "@/models/Payment";
import SecurityDeposit from "@/models/SecurityDeposit";
import PaymentRefund, {
  ensurePaymentRefundIndexes,
  type IPaymentRefund,
  type PaymentRefundKind,
  type PaymentRefundStatus,
} from "@/models/PaymentRefund";
import { financeDAL } from "@/lib/dal";
import { stripePaymentService } from "@/lib/services/stripe-payment.service";
import { createCaptureRefund } from "@/lib/services/paypal.service";
import { createRefund as createPaystackRefund } from "@/lib/services/paystack.service";
import { createRefund as createRazorpayRefund } from "@/lib/services/razorpay.service";
import {
  getRefundableReceivedAmount,
  normalizeProviderRefundStatus,
  refundAmountsMatch,
  resolveRefundProvider,
  type RefundProvider,
} from "@/lib/payments/refund-algorithms";
import { PaymentStatus } from "@/types";
import { SecurityDepositStatus } from "@/types";
import {
  depositMoney,
  securityDepositAvailableRefund,
} from "@/lib/security-deposits/accounting";
import { securityDepositAccountingService } from "@/lib/services/security-deposit-accounting.service";

export class PaymentRefundError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = "PaymentRefundError";
  }
}

export interface InitiatePaymentRefundInput {
  paymentId: string;
  initiatedBy: string;
  reason?: string;
  /** Required proof/reference for refunds sent outside an integrated gateway. */
  externalReference?: string;
  /** Explicit acknowledgement that the external/manual cash movement occurred. */
  confirmExternalRefund?: boolean;
}

export interface PaymentRefundResult {
  refund: IPaymentRefund;
  payment: unknown;
  status: PaymentRefundStatus;
  completed: boolean;
  message: string;
}

export interface InitiateSecurityDepositRefundInput {
  securityDepositId: string;
  initiatedBy: string;
  reason?: string;
  refundMethod: "bank_transfer" | "check" | "original_method";
  externalReference?: string;
  confirmExternalRefund?: boolean;
}

interface RefundInitiationContext {
  kind: PaymentRefundKind;
  amount?: number;
  securityDepositId?: string;
  forceManual?: boolean;
  returnMethod?: "bank_transfer" | "check" | "original_method";
}

interface ProviderRefundResult {
  id: string;
  status: string;
  amount?: number;
  currency?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusMessage(status: PaymentRefundStatus): string {
  switch (status) {
    case "succeeded":
      return "Refund cash movement and accounting finalization completed";
    case "reconciliation_required":
      return "The provider refund succeeded, but accounting finalization requires reconciliation";
    case "failed":
      return "Refund failed; verify the provider before attempting any retry";
    case "pending":
      return "Refund is pending at the payment provider; accounting has not been finalized";
    default:
      return "Refund is already being processed";
  }
}

class PaymentRefundService {
  async initiateFullRefund(
    input: InitiatePaymentRefundInput,
  ): Promise<PaymentRefundResult> {
    const depositReceipt = await SecurityDeposit.findOne({
      deletedAt: null,
      $or: [
        { collectedPaymentId: input.paymentId },
        { collectionPaymentIds: input.paymentId },
      ],
    })
      .select("_id status")
      .lean();
    if (depositReceipt) {
      throw new PaymentRefundError(
        "Security-deposit receipts must be settled through the deposit workflow so deductions and the held liability remain consistent",
        409,
      );
    }
    return this.initiateRefund(input, { kind: "payment_reversal" });
  }

  async initiateSecurityDepositReturn(
    input: InitiateSecurityDepositRefundInput,
  ): Promise<PaymentRefundResult> {
    const deposit = await SecurityDeposit.findOne({
      _id: input.securityDepositId,
      deletedAt: null,
    });
    if (!deposit)
      throw new PaymentRefundError("Security deposit not found", 404);
    if (deposit.status !== SecurityDepositStatus.COLLECTED) {
      throw new PaymentRefundError(
        "Only a fully collected security deposit can be returned",
        409,
      );
    }
    if (!deposit.invoiceId || !deposit.collectedPaymentId) {
      throw new PaymentRefundError(
        "This legacy deposit is not linked to its canonical invoice and receipt; reconcile it before refunding",
        409,
      );
    }

    const deductions = depositMoney(
      deposit.deductions.reduce((sum, item) => sum + item.amount, 0),
    );
    const amount = securityDepositAvailableRefund({
      collectedAmount: deposit.collectedAmount,
      totalDeductions: deductions,
      refundAmount: deposit.refundAmount,
    });
    if (amount <= 0) {
      throw new PaymentRefundError(
        "No cash refund remains; finalize this deposit as forfeited",
        409,
      );
    }

    const payment = await Payment.findById(deposit.collectedPaymentId).lean();
    if (!payment) {
      throw new PaymentRefundError(
        "Collected deposit receipt was not found",
        409,
      );
    }
    const received = getRefundableReceivedAmount(payment);
    if (input.refundMethod === "original_method" && amount !== received) {
      throw new PaymentRefundError(
        "A partial original-gateway refund is not safe without stored payment currency; send the net return externally and record its reference",
        409,
      );
    }

    return this.initiateRefund(
      {
        paymentId: String(deposit.collectedPaymentId),
        initiatedBy: input.initiatedBy,
        reason: input.reason,
        externalReference: input.externalReference,
        confirmExternalRefund: input.confirmExternalRefund,
      },
      {
        kind: "security_deposit_return",
        amount,
        securityDepositId: String(deposit._id),
        forceManual: input.refundMethod !== "original_method",
        returnMethod: input.refundMethod,
      },
    );
  }

  private async initiateRefund(
    input: InitiatePaymentRefundInput,
    context: RefundInitiationContext,
  ): Promise<PaymentRefundResult> {
    await ensurePaymentRefundIndexes();

    const payment = await Payment.findOne({
      _id: input.paymentId,
      deletedAt: null,
    });
    if (!payment) {
      throw new PaymentRefundError("Payment not found", 404);
    }

    const existing = await PaymentRefund.findOne(
      context.securityDepositId
        ? {
            $or: [
              { securityDepositId: context.securityDepositId },
              { paymentId: payment._id },
            ],
          }
        : { paymentId: payment._id },
    );
    if (existing) {
      const existingKind = existing.kind || "payment_reversal";
      if (existingKind !== context.kind) {
        throw new PaymentRefundError(
          "This receipt already has a different refund movement; reconcile it before continuing",
          409,
        );
      }
      if (
        existing.status === "provider_succeeded" ||
        existing.status === "reconciliation_required"
      ) {
        return this.finalizeAccounting(existing);
      }
      if (existing.status === "failed") {
        throw new PaymentRefundError(statusMessage(existing.status), 409);
      }
      return this.toResult(existing, payment);
    }

    if (
      payment.status !== PaymentStatus.PAID &&
      payment.status !== PaymentStatus.PARTIAL
    ) {
      const detail =
        payment.status === PaymentStatus.REFUNDED
          ? "This legacy payment is already marked refunded but has no cash-movement refund record; reconcile it before any provider action"
          : "Only paid or partially paid receipts can be refunded";
      throw new PaymentRefundError(detail, 409);
    }

    const reason = (input.reason || "").trim();
    if (reason.length < 3) {
      throw new PaymentRefundError(
        "A refund reason of at least 3 characters is required",
        400,
      );
    }

    const amount = context.amount ?? getRefundableReceivedAmount(payment);
    if (amount <= 0) {
      throw new PaymentRefundError(
        "The payment has no positive received amount to refund",
        409,
      );
    }

    const resolution = context.forceManual
      ? {
          provider: "manual" as const,
          missingRequiredReference: false,
        }
      : resolveRefundProvider(payment);
    if (resolution.missingRequiredReference) {
      throw new PaymentRefundError(
        `The ${resolution.provider} payment is missing its provider transaction reference; reconcile it before refunding`,
        409,
      );
    }

    const externalReference = (input.externalReference || "").trim();
    if (
      resolution.provider === "manual" &&
      (input.confirmExternalRefund !== true || externalReference.length < 3)
    ) {
      throw new PaymentRefundError(
        "Manual/external refunds require explicit confirmation and an external transaction reference",
        400,
      );
    }

    const idempotencyKey = context.securityDepositId
      ? `security-deposit-refund-${context.securityDepositId}`
      : `payment-refund-${String(payment._id)}`;
    let refund: IPaymentRefund;
    try {
      refund = await PaymentRefund.create({
        paymentId: payment._id,
        kind: context.kind,
        securityDepositId: context.securityDepositId,
        tenantId: payment.tenantId,
        propertyId: payment.propertyId,
        leaseId: payment.leaseId,
        initiatedBy: input.initiatedBy,
        amount,
        provider: resolution.provider,
        providerPaymentId: resolution.providerPaymentId,
        returnMethod: context.returnMethod,
        idempotencyKey,
        status: "initialized",
        reason,
        externalReference:
          resolution.provider === "manual" ? externalReference : undefined,
        initiatedAt: new Date(),
      });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      const raced = await PaymentRefund.findOne(
        context.securityDepositId
          ? {
              $or: [
                { securityDepositId: context.securityDepositId },
                { paymentId: payment._id },
              ],
            }
          : { paymentId: payment._id },
      );
      if (!raced) throw error;
      return this.toResult(raced, payment);
    }

    const claimed = await PaymentRefund.findOneAndUpdate(
      { _id: refund._id, status: "initialized" },
      { $set: { status: "processing", failureReason: null } },
      { new: true },
    );
    if (!claimed) {
      const current = await PaymentRefund.findById(refund._id);
      if (!current) {
        throw new PaymentRefundError("Refund audit record was lost", 500);
      }
      return this.toResult(current, payment);
    }
    refund = claimed;

    let providerResult: ProviderRefundResult;
    try {
      providerResult = await this.executeProviderRefund(refund);
    } catch (error) {
      await PaymentRefund.updateOne(
        { _id: refund._id, status: "processing" },
        {
          $set: {
            status: "failed",
            failureReason: errorMessage(error).slice(0, 1000),
          },
        },
      );
      throw new PaymentRefundError(
        `Refund provider request failed: ${errorMessage(error)}. Verify the provider before retrying.`,
        502,
      );
    }

    const normalizedStatus = normalizeProviderRefundStatus(
      refund.provider,
      providerResult.status,
    );
    const nextStatus: PaymentRefundStatus =
      normalizedStatus === "succeeded"
        ? "provider_succeeded"
        : normalizedStatus;

    const updated = await PaymentRefund.findOneAndUpdate(
      { _id: refund._id, status: "processing" },
      {
        $set: {
          status: nextStatus,
          providerRefundId: providerResult.id,
          providerStatus: providerResult.status,
          providerAmount: providerResult.amount,
          currency: providerResult.currency,
          failureReason:
            normalizedStatus === "failed"
              ? `Provider returned ${providerResult.status}`
              : null,
        },
      },
      { new: true },
    );
    if (!updated) {
      throw new PaymentRefundError(
        "Refund state changed concurrently; refresh before taking further action",
        409,
      );
    }

    if (updated.status === "provider_succeeded") {
      return this.finalizeAccounting(updated);
    }
    if (updated.status === "failed") {
      throw new PaymentRefundError(statusMessage(updated.status), 502);
    }
    return this.toResult(updated, payment);
  }

  private async executeProviderRefund(
    refund: IPaymentRefund,
  ): Promise<ProviderRefundResult> {
    const providerPaymentId = refund.providerPaymentId || "";
    switch (refund.provider) {
      case "stripe":
        const stripeRefund = await stripePaymentService.processRefund(
          providerPaymentId,
          {
            idempotencyKey: refund.idempotencyKey,
            metadata: {
              paymentId: String(refund.paymentId),
              refundId: String(refund._id),
            },
          },
        );
        return {
          id: stripeRefund.refundId,
          status: stripeRefund.status,
          amount: stripeRefund.amount,
          currency: stripeRefund.currency,
        };
      case "paypal":
        return createCaptureRefund(providerPaymentId, refund.idempotencyKey);
      case "paystack":
        return createPaystackRefund(providerPaymentId, refund.reason);
      case "razorpay":
        return createRazorpayRefund(
          providerPaymentId,
          refund.idempotencyKey,
          refund.reason,
        );
      case "manual":
        return {
          id: refund.externalReference || refund.idempotencyKey,
          status: "confirmed",
          amount: refund.amount,
        };
    }
  }

  private async finalizeAccounting(
    refund: IPaymentRefund,
  ): Promise<PaymentRefundResult> {
    try {
      if (!refundAmountsMatch(refund.amount, refund.providerAmount)) {
        throw new Error(
          `Provider refund amount (${refund.providerAmount ?? "missing"}) does not match the local received amount (${refund.amount})`,
        );
      }

      const payment = await Payment.findById(refund.paymentId);
      if (!payment) throw new Error("Payment not found during reversal");

      const refundKind = refund.kind || "payment_reversal";
      if (refundKind === "security_deposit_return") {
        await securityDepositAccountingService.finalizeRefundMovement(refund);
      } else if (payment.status !== PaymentStatus.REFUNDED) {
        const hasInvoiceContext =
          Boolean(payment.invoiceId) || (payment.allocations?.length ?? 0) > 0;

        if (hasInvoiceContext) {
          await financeDAL.reversePayment(String(payment._id));
        } else {
          const note = `${payment.notes || ""} [REFUNDED ${String(refund._id)}]`
            .trim()
            .slice(0, 1000);
          const update = await Payment.updateOne(
            {
              _id: payment._id,
              deletedAt: null,
              status: { $in: [PaymentStatus.PAID, PaymentStatus.PARTIAL] },
            },
            {
              $set: {
                status: PaymentStatus.REFUNDED,
                syncStatus: "pending",
                lastSyncedAt: new Date(),
                notes: note,
              },
            },
          );
          if (update.modifiedCount !== 1) {
            const latest = await Payment.findById(payment._id).select("status");
            if (latest?.status !== PaymentStatus.REFUNDED) {
              throw new Error("Payment changed during refund reversal; retry");
            }
          }
        }
      }

      const completed = await PaymentRefund.findOneAndUpdate(
        {
          _id: refund._id,
          status: { $in: ["provider_succeeded", "reconciliation_required"] },
        },
        {
          $set: {
            status: "succeeded",
            completedAt: new Date(),
            failureReason: null,
          },
        },
        { new: true },
      );
      const finalRefund =
        completed || (await PaymentRefund.findById(refund._id));
      if (!finalRefund) throw new Error("Refund audit record not found");
      return this.toResult(
        finalRefund,
        await Payment.findById(refund.paymentId),
      );
    } catch (error) {
      const reconciliable = await PaymentRefund.findOneAndUpdate(
        { _id: refund._id },
        {
          $set: {
            status: "reconciliation_required",
            failureReason: errorMessage(error).slice(0, 1000),
          },
        },
        { new: true },
      );
      if (!reconciliable) throw error;
      return this.toResult(
        reconciliable,
        await Payment.findById(refund.paymentId),
      );
    }
  }

  private toResult(
    refund: IPaymentRefund,
    payment: unknown,
  ): PaymentRefundResult {
    return {
      refund,
      payment,
      status: refund.status,
      completed: refund.status === "succeeded",
      message: statusMessage(refund.status),
    };
  }
}

export const paymentRefundService = new PaymentRefundService();
