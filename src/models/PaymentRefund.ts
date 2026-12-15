import mongoose, { Document, Schema } from "mongoose";
import type { RefundProvider } from "@/lib/payments/refund-algorithms";

export const PAYMENT_REFUND_STATUSES = [
  "initialized",
  "processing",
  "pending",
  "provider_succeeded",
  "succeeded",
  "failed",
  "reconciliation_required",
] as const;

export type PaymentRefundStatus = (typeof PAYMENT_REFUND_STATUSES)[number];
export type PaymentRefundKind = "payment_reversal" | "security_deposit_return";

export interface IPaymentRefund extends Document {
  paymentId: mongoose.Types.ObjectId;
  kind: PaymentRefundKind;
  securityDepositId?: mongoose.Types.ObjectId;
  tenantId: mongoose.Types.ObjectId;
  propertyId: mongoose.Types.ObjectId;
  leaseId?: mongoose.Types.ObjectId;
  initiatedBy: mongoose.Types.ObjectId;
  amount: number;
  currency?: string;
  provider: RefundProvider;
  providerPaymentId?: string;
  providerRefundId?: string;
  providerStatus?: string;
  providerAmount?: number;
  returnMethod?: "bank_transfer" | "check" | "original_method";
  idempotencyKey: string;
  status: PaymentRefundStatus;
  reason: string;
  externalReference?: string;
  failureReason?: string;
  initiatedAt: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentRefundSchema = new Schema<IPaymentRefund>(
  {
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
      required: true,
    },
    kind: {
      type: String,
      enum: ["payment_reversal", "security_deposit_return"],
      required: true,
      default: "payment_reversal",
    },
    securityDepositId: {
      type: Schema.Types.ObjectId,
      ref: "SecurityDeposit",
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: true,
    },
    leaseId: { type: Schema.Types.ObjectId, ref: "Lease" },
    initiatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    amount: { type: Number, required: true, min: 0.01 },
    currency: { type: String, trim: true, uppercase: true },
    provider: {
      type: String,
      enum: ["stripe", "paypal", "paystack", "razorpay", "manual"],
      required: true,
    },
    providerPaymentId: { type: String, trim: true },
    providerRefundId: { type: String, trim: true },
    providerStatus: { type: String, trim: true },
    providerAmount: { type: Number, min: 0 },
    returnMethod: {
      type: String,
      enum: ["bank_transfer", "check", "original_method"],
    },
    idempotencyKey: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: PAYMENT_REFUND_STATUSES,
      required: true,
      default: "initialized",
    },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    externalReference: { type: String, trim: true, maxlength: 200 },
    failureReason: { type: String, trim: true, maxlength: 1000 },
    initiatedAt: { type: Date, required: true, default: Date.now },
    completedAt: { type: Date },
  },
  {
    timestamps: true,
    collection: "paymentrefunds",
  },
);

PaymentRefundSchema.index({ paymentId: 1 }, { unique: true });
PaymentRefundSchema.index(
  { securityDepositId: 1 },
  {
    unique: true,
    partialFilterExpression: { securityDepositId: { $type: "objectId" } },
  },
);
PaymentRefundSchema.index({ idempotencyKey: 1 }, { unique: true });
PaymentRefundSchema.index({ status: 1, updatedAt: 1 });
PaymentRefundSchema.index({ tenantId: 1, completedAt: -1 });
PaymentRefundSchema.index({ propertyId: 1, completedAt: -1 });
PaymentRefundSchema.index(
  { provider: 1, providerRefundId: 1 },
  {
    unique: true,
    partialFilterExpression: { providerRefundId: { $type: "string" } },
  },
);

const PaymentRefund =
  (mongoose.models?.PaymentRefund as mongoose.Model<IPaymentRefund>) ||
  mongoose.model<IPaymentRefund>("PaymentRefund", PaymentRefundSchema);

let ensurePaymentRefundIndexesPromise: Promise<void> | null = null;

/** Refund idempotency is financial correctness, so callers await these indexes. */
export async function ensurePaymentRefundIndexes(): Promise<void> {
  if (!ensurePaymentRefundIndexesPromise) {
    ensurePaymentRefundIndexesPromise = PaymentRefund.createIndexes().catch(
      (error) => {
        ensurePaymentRefundIndexesPromise = null;
        throw error;
      },
    );
  }
  await ensurePaymentRefundIndexesPromise;
}

export default PaymentRefund;
