import mongoose, { Schema, Document, Model } from "mongoose";

/**
 * PropertyPro - Communication Log
 *
 * One row per outbound message the system decided to send. It serves two jobs
 * at once, and both matter:
 *
 *  1. Deduplication. `dedupeKey` is uniquely indexed and a row is reserved
 *     BEFORE the message is handed to SMTP. Two app instances, an overlapping
 *     cron run, or a retry after a crash all collide on the same key, so a
 *     notice can only ever be delivered once. This replaces the previous
 *     in-memory scheduler, which kept its "already sent" state in a process
 *     variable and therefore re-sent the same overdue notice every day, once
 *     per running instance.
 *
 *  2. Audit trail. Staff can see exactly what a tenant was sent and when —
 *     which is the evidence a collections or eviction conversation depends on.
 *
 * Rows are never deleted on failure: a failed attempt keeps its row so the
 * attempt counter can stop a broken address from being retried forever.
 */

export type CommunicationChannel = "email";

export type CommunicationKind =
  | "rent_reminder"
  | "overdue_notice"
  | "lease_expiry"
  | "invoice_delivery"
  | "manual_invoice_email";

export type CommunicationStatus = "pending" | "sent" | "failed";

/** A failed row may be retried until it reaches this many attempts. */
export const MAX_COMMUNICATION_ATTEMPTS = 3;

export interface ICommunicationLog extends Document {
  channel: CommunicationChannel;
  kind: CommunicationKind;
  dedupeKey: string;
  status: CommunicationStatus;
  attempts: number;
  recipientUserId?: mongoose.Types.ObjectId;
  recipientEmail: string;
  recipientRole?: string;
  invoiceId?: mongoose.Types.ObjectId;
  leaseId?: mongoose.Types.ObjectId;
  propertyId?: mongoose.Types.ObjectId;
  subject?: string;
  /** Which scheduled slot produced this message (see lib/notifications/policy). */
  slotIndex?: number;
  slotDate?: Date;
  /** True when the dispatcher was in dry-run mode and nothing was transmitted. */
  dryRun: boolean;
  sentAt?: Date;
  lastAttemptAt?: Date;
  error?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const CommunicationLogSchema = new Schema<ICommunicationLog>(
  {
    channel: {
      type: String,
      enum: ["email"],
      default: "email",
      required: true,
    },
    kind: {
      type: String,
      enum: [
        "rent_reminder",
        "overdue_notice",
        "lease_expiry",
        "invoice_delivery",
        "manual_invoice_email",
      ],
      required: true,
      index: true,
    },
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["pending", "sent", "failed"],
      default: "pending",
      required: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },
    recipientEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    recipientRole: {
      type: String,
      trim: true,
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      index: true,
    },
    leaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
      index: true,
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
    },
    subject: {
      type: String,
      trim: true,
      maxlength: 300,
    },
    slotIndex: {
      type: Number,
      min: 0,
    },
    slotDate: {
      type: Date,
    },
    dryRun: {
      type: Boolean,
      default: false,
    },
    sentAt: {
      type: Date,
    },
    lastAttemptAt: {
      type: Date,
    },
    error: {
      type: String,
      trim: true,
      maxlength: 1000,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    collection: "communication_logs",
  }
);

// Recipient timeline — powers "what has this tenant been sent?" in the UI.
CommunicationLogSchema.index({ recipientUserId: 1, createdAt: -1 });
// Per-invoice history, used by the invoice detail view.
CommunicationLogSchema.index({ invoiceId: 1, createdAt: -1 });
// Operational queries: the last run's summary, stuck reservations.
CommunicationLogSchema.index({ status: 1, createdAt: -1 });

const CommunicationLog: Model<ICommunicationLog> =
  (mongoose.models.CommunicationLog as Model<ICommunicationLog>) ||
  mongoose.model<ICommunicationLog>("CommunicationLog", CommunicationLogSchema);

/**
 * Ensure the unique index exists. Mongoose only builds indexes in the
 * background on first model use, and the whole dedupe guarantee rests on this
 * one; the cron calls it before dispatching so a fresh install cannot run a
 * send pass against an unindexed collection.
 */
export async function ensureCommunicationLogIndexes(): Promise<void> {
  await CommunicationLog.syncIndexes();
}

export default CommunicationLog;
