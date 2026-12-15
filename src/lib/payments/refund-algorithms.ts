import { PaymentMethod } from "@/types";

export type RefundProvider =
  | "stripe"
  | "paypal"
  | "paystack"
  | "razorpay"
  | "manual";

export type NormalizedRefundStatus = "succeeded" | "pending" | "failed";

export interface RefundProviderResolution {
  provider: RefundProvider;
  providerPaymentId?: string;
  missingRequiredReference?: boolean;
}

interface RefundablePaymentReferences {
  paymentMethod?: PaymentMethod | string;
  stripePaymentIntentId?: string;
  paypalCaptureId?: string;
  razorpayPaymentId?: string;
  paystackReference?: string;
}

/**
 * Resolve the rail that actually moved the money. Stored provider references
 * take precedence over the display payment method because older card records
 * can represent either Stripe charges or externally-recorded/manual receipts.
 */
export function resolveRefundProvider(
  payment: RefundablePaymentReferences,
): RefundProviderResolution {
  if (payment.stripePaymentIntentId) {
    return {
      provider: "stripe",
      providerPaymentId: payment.stripePaymentIntentId,
    };
  }
  if (payment.paypalCaptureId) {
    return {
      provider: "paypal",
      providerPaymentId: payment.paypalCaptureId,
    };
  }
  if (payment.razorpayPaymentId) {
    return {
      provider: "razorpay",
      providerPaymentId: payment.razorpayPaymentId,
    };
  }
  if (payment.paystackReference) {
    return {
      provider: "paystack",
      providerPaymentId: payment.paystackReference,
    };
  }

  const expectedGateway: Partial<Record<string, RefundProvider>> = {
    [PaymentMethod.PAYPAL]: "paypal",
    [PaymentMethod.RAZORPAY]: "razorpay",
    [PaymentMethod.PAYSTACK]: "paystack",
  };
  const provider = payment.paymentMethod
    ? expectedGateway[payment.paymentMethod]
    : undefined;

  if (provider) {
    return { provider, missingRequiredReference: true };
  }

  return { provider: "manual" };
}

/** Only final provider states are allowed to change invoice/payment books. */
export function normalizeProviderRefundStatus(
  provider: RefundProvider,
  rawStatus: string | null | undefined,
): NormalizedRefundStatus {
  if (provider === "manual") return "succeeded";

  const status = (rawStatus || "").trim().toLowerCase();
  const succeeded: Record<Exclude<RefundProvider, "manual">, string[]> = {
    stripe: ["succeeded"],
    paypal: ["completed"],
    razorpay: ["processed"],
    paystack: ["processed", "success", "succeeded"],
  };
  const failed = new Set([
    "failed",
    "canceled",
    "cancelled",
    "denied",
    "expired",
  ]);

  if (succeeded[provider].includes(status)) return "succeeded";
  if (failed.has(status)) return "failed";
  return "pending";
}

/** Full refunds return the cash actually received, not the scheduled amount. */
export function getRefundableReceivedAmount(payment: {
  amount?: number;
  amountPaid?: number;
}): number {
  const amountPaid = Number(payment.amountPaid || 0);
  if (amountPaid > 0) return Number(amountPaid.toFixed(2));
  const amount = Number(payment.amount || 0);
  return amount > 0 ? Number(amount.toFixed(2)) : 0;
}

/** Provider and local full-refund amounts must agree to the stored cent. */
export function refundAmountsMatch(
  expectedAmount: number,
  providerAmount: number | null | undefined,
): boolean {
  if (providerAmount == null || !Number.isFinite(providerAmount)) return false;
  return Math.round(expectedAmount * 100) === Math.round(providerAmount * 100);
}
