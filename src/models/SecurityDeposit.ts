/**
 * PropertyPro - Security Deposit Model
 * Tracks security deposits throughout the lease lifecycle:
 * collection, deductions, and refund processing
 */

import mongoose, { Schema, Model } from "mongoose";
import {
  ISecurityDeposit,
  SecurityDepositStatus,
  DeductionCategory,
} from "@/types";

const DeductionSchema = new Schema(
  {
    category: {
      type: String,
      enum: Object.values(DeductionCategory),
      required: true,
    },
    description: {
      type: String,
      required: true,
      maxlength: 500,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      index: true,
    },
    photos: [{ type: String }],
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const SecurityDepositSchema = new Schema<ISecurityDeposit>(
  {
    leaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
      required: true,
      index: true,
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: true,
      index: true,
    },
    unitId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0, "Deposit amount cannot be negative"],
    },
    status: {
      type: String,
      enum: Object.values(SecurityDepositStatus),
      default: SecurityDepositStatus.PENDING,
      index: true,
    },
    collectedDate: { type: Date },
    collectedAmount: { type: Number, min: 0, default: 0 },
    collectedPaymentId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
    },
    collectionPaymentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "Payment" }],
      default: [],
    },
    collectionClaimId: { type: Schema.Types.ObjectId },
    deductions: [DeductionSchema],
    refundAmount: { type: Number, min: 0 },
    refundDate: { type: Date },
    refundMethod: { type: String },
    refundPaymentId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
    },
    refundId: {
      type: Schema.Types.ObjectId,
      ref: "PaymentRefund",
    },
    refundNotes: { type: String, maxlength: 1000 },
    notes: { type: String, maxlength: 1000 },
    accountingSyncStatus: {
      type: String,
      enum: ["synced", "reconciliation_required"],
      default: "synced",
    },
    accountingSyncError: { type: String, maxlength: 1000 },
    lastAccountingSyncAt: { type: Date },
    deletedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Virtual: total deductions
SecurityDepositSchema.virtual("totalDeductions").get(function () {
  return this.deductions.reduce(
    (sum: number, d: { amount: number }) => sum + d.amount,
    0,
  );
});

// Virtual: cash still owed back from the collected liability.
SecurityDepositSchema.virtual("availableRefund").get(function () {
  const totalDeductions = this.deductions.reduce(
    (sum: number, d: { amount: number }) => sum + d.amount,
    0,
  );
  return Math.max(
    0,
    Math.round(
      ((this.collectedAmount || 0) -
        totalDeductions -
        (this.refundId ? this.refundAmount || 0 : 0)) *
        100,
    ) / 100,
  );
});

// Index for soft delete queries
SecurityDepositSchema.index({ deletedAt: 1 });

// Compound index for lease+tenant lookups
SecurityDepositSchema.index({ leaseId: 1, tenantId: 1 });

// A lease has one deposit liability throughout its complete lifecycle. A
// refund/forfeiture closes that liability; it must not make room for a second
// non-deleted deposit charge on the same lease.
SecurityDepositSchema.index(
  { leaseId: 1 },
  {
    unique: true,
    name: "unique_deposit_per_lease",
    partialFilterExpression: { deletedAt: null },
  },
);

const SecurityDeposit: Model<ISecurityDeposit> =
  mongoose.models.SecurityDeposit ||
  mongoose.model<ISecurityDeposit>("SecurityDeposit", SecurityDepositSchema);

let ensureSecurityDepositIndexesPromise: Promise<void> | null = null;

export async function ensureSecurityDepositIndexes(): Promise<void> {
  if (ensureSecurityDepositIndexesPromise) {
    return ensureSecurityDepositIndexesPromise;
  }

  ensureSecurityDepositIndexesPromise = (async () => {
    const collection = mongoose.connection.collection("securitydeposits");
    const duplicateLeases = await collection
      .aggregate([
        { $match: { deletedAt: null } },
        { $group: { _id: "$leaseId", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 1 },
      ])
      .toArray();
    if (duplicateLeases.length > 0) {
      throw new Error(
        "Cannot enforce one security deposit per lease until duplicate liabilities are reconciled",
      );
    }
    await collection
      .dropIndex("unique_live_deposit_per_lease")
      .catch((error: { code?: number; codeName?: string }) => {
        if (error?.code !== 27 && error?.codeName !== "IndexNotFound") {
          throw error;
        }
      });
    await collection.createIndex(
      { leaseId: 1 },
      {
        unique: true,
        name: "unique_deposit_per_lease",
        partialFilterExpression: { deletedAt: null },
      },
    );
  })().catch((error) => {
    ensureSecurityDepositIndexesPromise = null;
    throw error;
  });

  await ensureSecurityDepositIndexesPromise;
}

export default SecurityDeposit;
