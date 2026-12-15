import type { HydratedDocument } from "mongoose";
import { Payment } from "@/models";
import { PaymentStatus, type IPayment } from "@/types";

export type InvoiceGatewayProvider =
  | "stripe"
  | "paypal"
  | "razorpay"
  | "paystack";

const MONEY_EPSILON = 0.005;
export const ACTIVE_GATEWAY_ATTEMPT_STATUSES = [
  PaymentStatus.PENDING,
  PaymentStatus.OVERDUE,
] as const;

/**
 * One stable key represents the invoice's checkout slot. The observed balance
 * is stored separately for audit/reuse decisions; changing the balance must not
 * unlock a second provider order while the first one is still captureable.
 */
export function buildInvoiceGatewayAttemptKey(invoiceId: string): string {
  if (!invoiceId) throw new Error("A valid invoice is required");
  return `invoice:${invoiceId}`;
}

export function canReuseInvoiceGatewayAttempt(
  payment: Pick<IPayment, "amount" | "status" | "gatewayAttempt">,
  provider: InvoiceGatewayProvider,
  amount: number,
  flow?: "checkout" | "intent",
): boolean {
  return (
    ACTIVE_GATEWAY_ATTEMPT_STATUSES.includes(
      payment.status as (typeof ACTIVE_GATEWAY_ATTEMPT_STATUSES)[number],
    ) &&
    payment.gatewayAttempt?.provider === provider &&
    (!flow || payment.gatewayAttempt?.flow === flow) &&
    Math.abs(Number(payment.amount) - amount) < MONEY_EPSILON
  );
}

interface AcquireInvoiceGatewayAttemptInput {
  invoiceId: string;
  balanceRemaining: number;
  provider: InvoiceGatewayProvider;
  flow?: "checkout" | "intent";
  paymentData: Record<string, unknown>;
}

export interface AcquiredInvoiceGatewayAttempt {
  payment: HydratedDocument<IPayment>;
  created: boolean;
}

function isActiveAttemptConflict(error: unknown): boolean {
  const mongoError = error as {
    code?: number;
    keyPattern?: Record<string, number>;
    message?: string;
  };
  return (
    mongoError?.code === 11000 &&
    (Boolean(mongoError.keyPattern?.["gatewayAttempt.key"]) ||
      Boolean(mongoError.message?.includes("active_invoice_gateway_attempt")))
  );
}

/**
 * Acquire the one live checkout slot for an invoice balance. The unique
 * partial index is the authoritative CAS; the duplicate-key loser reads and
 * reuses the winner rather than minting another external charge attempt.
 */
export async function acquireInvoiceGatewayAttempt({
  invoiceId,
  balanceRemaining,
  provider,
  flow,
  paymentData,
}: AcquireInvoiceGatewayAttemptInput): Promise<AcquiredInvoiceGatewayAttempt> {
  if (!Number.isFinite(balanceRemaining) || balanceRemaining <= 0) {
    throw new Error("A positive outstanding balance is required");
  }
  const key = buildInvoiceGatewayAttemptKey(invoiceId);
  const payment = new Payment({
    ...paymentData,
    gatewayAttempt: { key, provider, flow, balanceSnapshot: balanceRemaining },
  });

  try {
    await payment.save();
    return { payment, created: true };
  } catch (error) {
    if (!isActiveAttemptConflict(error)) throw error;

    const existing = await Payment.findOne({
      "gatewayAttempt.key": key,
      status: { $in: ACTIVE_GATEWAY_ATTEMPT_STATUSES },
      deletedAt: null,
    });
    if (!existing) throw error;
    return { payment: existing, created: false };
  }
}

/** Release the checkout slot when provider initialization definitively fails. */
export async function failInvoiceGatewayAttempt(
  paymentId: string,
  reason: string,
): Promise<void> {
  await Payment.updateOne(
    { _id: paymentId, status: { $in: ACTIVE_GATEWAY_ATTEMPT_STATUSES } },
    {
      $set: {
        status: PaymentStatus.FAILED,
        notes: reason.slice(0, 1000),
      },
    },
  );
}
