import mongoose, { Schema, Model } from "mongoose";
import {
  IPayment,
  PaymentType,
  PaymentStatus,
  PaymentMethod,
  PaymentFrequency,
  IPaymentSchedule,
  ILateFeeConfig,
} from "@/types";
import { formatCurrency } from "@/lib/utils/formatting";
import { isTenantAccessRole } from "@/lib/model-access";

// Payment Schedule subdocument schema
const PaymentScheduleSchema = new Schema<IPaymentSchedule>(
  {
    frequency: {
      type: String,
      enum: Object.values(PaymentFrequency),
      required: [true, "Payment frequency is required"],
    },
    startDate: {
      type: Date,
      required: [true, "Schedule start date is required"],
    },
    endDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field
          // In query-update validation `this` is not the document, so this
          // cross-field rule can only be enforced on document saves.
          if (!(this instanceof mongoose.Document)) return true;
          return date > this.startDate;
        },
        message: "End date must be after start date",
      },
    },
    dayOfMonth: {
      type: Number,
      min: [1, "Day of month must be between 1 and 31"],
      max: [31, "Day of month must be between 1 and 31"],
    },
    dayOfWeek: {
      type: Number,
      min: [0, "Day of week must be between 0 and 6"],
      max: [6, "Day of week must be between 0 and 6"],
    },
    customInterval: {
      type: Number,
      min: [1, "Custom interval must be at least 1"],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    nextDueDate: {
      type: Date,
    },
    lastGeneratedDate: {
      type: Date,
    },
  },
  { _id: false },
);

// Late Fee Configuration subdocument schema
const LateFeeConfigSchema = new Schema<ILateFeeConfig>(
  {
    enabled: {
      type: Boolean,
      default: false,
    },
    gracePeriodDays: {
      type: Number,
      default: 5,
      min: [0, "Grace period cannot be negative"],
      max: [30, "Grace period cannot exceed 30 days"],
    },
    feeType: {
      type: String,
      enum: ["fixed", "percentage", "tiered", "daily"],
      default: "fixed",
    },
    feeAmount: {
      type: Number,
      required: [true, "Fee amount is required"],
      min: [0, "Fee amount cannot be negative"],
    },
    maxFeeAmount: {
      type: Number,
      min: [0, "Maximum fee amount cannot be negative"],
    },
    compoundDaily: {
      type: Boolean,
      default: false,
    },
    minFeeAmount: {
      type: Number,
      min: [0, "Minimum fee amount cannot be negative"],
    },
    dailyLateFee: {
      type: Number,
      min: [0, "Daily late fee cannot be negative"],
    },
    percentageFee: {
      type: Number,
      min: [0, "Percentage fee cannot be negative"],
      max: [100, "Percentage fee cannot exceed 100%"],
    },
    flatFee: {
      type: Number,
      min: [0, "Flat fee cannot be negative"],
    },
    maxLateFee: {
      type: Number,
      min: [0, "Maximum late fee cannot be negative"],
    },
    tiers: {
      type: [
        {
          daysOverdue: {
            type: Number,
            required: true,
            min: [1, "Days overdue must be at least 1"],
          },
          amount: {
            type: Number,
            required: true,
            min: [0, "Tier amount cannot be negative"],
          },
          percentage: {
            type: Number,
            min: [0, "Tier percentage cannot be negative"],
            max: [100, "Tier percentage cannot exceed 100%"],
          },
        },
      ],
      default: [],
    },
    notificationDays: {
      type: [Number],
      default: [3, 7, 14],
      validate: {
        validator: function (days: number[]) {
          return days.every((day) => day > 0 && day <= 365);
        },
        message: "Notification days must be between 1 and 365",
      },
    },
  },
  { _id: false },
);

// Proration data subdocument schema
const ProrationDataSchema = new Schema(
  {
    isProrated: {
      type: Boolean,
      default: false,
    },
    originalAmount: {
      type: Number,
      min: [0, "Original amount cannot be negative"],
    },
    proratedAmount: {
      type: Number,
      min: [0, "Prorated amount cannot be negative"],
    },
    startDate: {
      type: Date,
      required: [true, "Proration start date is required"],
    },
    endDate: {
      type: Date,
      required: [true, "Proration end date is required"],
    },
    daysInPeriod: {
      type: Number,
      min: [1, "Days in period must be at least 1"],
    },
    dailyRate: {
      type: Number,
      min: [0, "Daily rate cannot be negative"],
    },
    method: {
      type: String,
      enum: ["daily", "calendar", "banking"],
      default: "daily",
    },
  },
  { _id: false },
);

const PaymentSchema = new Schema<IPayment>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Tenant ID is required"],
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: [true, "Property ID is required"],
    },
    unitId: {
      type: Schema.Types.ObjectId,
    },
    leaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      index: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    deletedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    amount: {
      type: Number,
      required: [true, "Payment amount is required"],
      min: [0.01, "Payment amount must be at least $0.01"],
      max: [100000, "Payment amount cannot exceed $100,000"],
    },
    amountPaid: {
      type: Number,
      default: 0,
      min: [0, "Amount paid cannot be negative"],
      validate: {
        validator: function (amountPaid: number) {
          if (!(this instanceof mongoose.Document)) return true;
          return amountPaid <= this.amount;
        },
        message: "Amount paid cannot exceed total amount",
      },
    },
    type: {
      type: String,
      enum: Object.values(PaymentType),
      required: [true, "Payment type is required"],
    },
    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      default: PaymentStatus.PENDING,
      required: [true, "Payment status is required"],
    },
    paymentMethod: {
      type: String,
      enum: Object.values(PaymentMethod),
      trim: true,
    },
    dueDate: {
      type: Date,
      required: [true, "Due date is required"],
    },
    paidDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field
          if (!(this instanceof mongoose.Document)) return true;
          // A new record may legitimately capture money received before the
          // record existed (backdated manual receipts); createdAt is stamped
          // at save time, so only enforce ordering on later edits.
          if (this.isNew) return true;
          return date >= this.createdAt;
        },
        message: "Paid date cannot be before payment creation",
      },
    },
    stripePaymentIntentId: {
      type: String,
      trim: true,
      // Unique+sparse index declared in the indexes section below.
    },
    stripeCheckoutSessionId: {
      type: String,
      trim: true,
      sparse: true,
    },
    stripePaymentMethodId: {
      type: String,
      trim: true,
      sparse: true, // Allow multiple null values
    },
    stripeCustomerId: {
      type: String,
      trim: true,
      sparse: true, // Allow multiple null values
    },
    paypalOrderId: {
      type: String,
      trim: true,
      // Unique+sparse index declared in the indexes section below.
    },
    paypalCaptureId: {
      type: String,
      trim: true,
      sparse: true, // Allow multiple null values
    },
    razorpayOrderId: {
      type: String,
      trim: true,
      // Unique+sparse index declared in the indexes section below.
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      sparse: true, // Allow multiple null values
    },
    paystackReference: {
      type: String,
      trim: true,
      // Unique+sparse index declared in the indexes section below.
    },
    gatewayAttempt: {
      key: {
        type: String,
        trim: true,
      },
      provider: {
        type: String,
        enum: ["stripe", "paypal", "razorpay", "paystack"],
      },
      flow: {
        type: String,
        enum: ["checkout", "intent"],
      },
      balanceSnapshot: {
        type: Number,
        min: 0,
      },
      checkoutUrl: {
        type: String,
        trim: true,
      },
      accessCode: {
        type: String,
        trim: true,
      },
      currency: {
        type: String,
        trim: true,
        uppercase: true,
      },
      amountMinor: {
        type: Number,
        min: 0,
      },
    },
    description: {
      type: String,
      trim: true,
      maxlength: [500, "Description cannot exceed 500 characters"],
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [1000, "Notes cannot exceed 1000 characters"],
    },
    receiptUrl: {
      type: String,
      trim: true,
    },

    // Allocation tracking for invoice applications
    allocations: {
      type: [
        new Schema(
          {
            invoiceId: {
              type: Schema.Types.ObjectId,
              ref: "Invoice",
              required: true,
            },
            amount: { type: Number, required: true, min: 0 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },

    // Enhanced payment scheduling
    schedule: {
      type: PaymentScheduleSchema,
    },
    parentPaymentId: {
      type: Schema.Types.ObjectId,
      ref: "Payment",
    },
    isRecurring: {
      type: Boolean,
      default: false,
    },

    // Late fee management
    lateFeeConfig: {
      type: LateFeeConfigSchema,
    },
    lateFeeApplied: {
      type: Number,
      default: 0,
      min: [0, "Late fee applied cannot be negative"],
    },
    lateFeeDate: {
      type: Date,
    },

    // Proration tracking
    prorationData: {
      type: ProrationDataSchema,
    },

    // Communication tracking
    remindersSent: {
      type: [
        {
          type: {
            type: String,
            enum: ["reminder", "overdue", "final_notice", "confirmation"],
            required: true,
          },
          sentDate: {
            type: Date,
            required: true,
          },
          method: {
            type: String,
            enum: ["email", "sms", "push", "email,sms"],
            required: true,
          },
          templateId: {
            type: String,
          },
          success: {
            type: Boolean,
            default: true,
          },
        },
      ],
      default: [],
    },

    // Enhanced status tracking
    statusHistory: {
      type: [
        {
          status: {
            type: String,
            enum: Object.values(PaymentStatus),
            required: true,
          },
          changedAt: {
            type: Date,
            required: true,
            default: Date.now,
          },
          changedBy: {
            type: String,
            default: "system",
          },
          reason: {
            type: String,
          },
        },
      ],
      default: [],
    },

    // Payment tracking
    paymentHistory: {
      type: [
        {
          amount: {
            type: Number,
            required: [true, "Payment history amount is required"],
            min: [0.01, "Payment amount must be at least $0.01"],
          },
          paymentMethod: {
            type: String,
            enum: Object.values(PaymentMethod),
            required: [true, "Payment method is required"],
          },
          paidDate: {
            type: Date,
            required: [true, "Payment date is required"],
          },
          transactionId: {
            type: String,
            trim: true,
          },
          notes: {
            type: String,
            trim: true,
            maxlength: [500, "Payment notes cannot exceed 500 characters"],
          },
        },
      ],
      default: [],
    },

    deletedAt: {
      type: Date,
      default: null,
    },

    // Optimistic locking version field
    version: {
      type: Number,
      default: 0,
    },

    // Synchronization tracking
    lastSyncedAt: {
      type: Date,
      default: Date.now,
    },
    syncStatus: {
      type: String,
      enum: ["synced", "pending", "failed"],
      default: "synced",
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    versionKey: "version",
    toJSON: {
      virtuals: true,
      transform: function (_doc, ret) {
        delete (ret as { __v?: number }).__v;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  },
);

// ============================================================================
// INDEXES AND CONSTRAINTS FOR DATA INTEGRITY
// ============================================================================

// NOTE: the old unique (leaseId, type=rent, dueDate) obligation index is
// deliberately gone. Payment records money received, so two legitimate
// same-day partial rent receipts for one lease must both be storable; charge
// idempotency is enforced on Invoice instead (unique_invoice_period_per_lease).
// ensurePaymentIndexes() drops the old index from existing databases.
PaymentSchema.index(
  { leaseId: 1, type: 1, dueDate: 1 },
  {
    name: "lease_payment_due_date_lookup",
  },
);

PaymentSchema.index(
  { tenantId: 1, status: 1, dueDate: 1 },
  {
    name: "tenant_payment_status_lookup",
  },
);

PaymentSchema.index(
  { propertyId: 1, status: 1, createdAt: -1 },
  {
    name: "property_payment_history",
  },
);

PaymentSchema.index(
  { status: 1, dueDate: 1 },
  {
    name: "payment_status_due_date",
  },
);

// Gateway transaction references are unique per gateway: one Payment per
// charge. Combined with sparse (multiple nulls allowed), this is the DB-level
// idempotency backstop that prevents two Payment docs for the same gateway
// order/intent (defence-in-depth for the webhook + client-verify double-credit
// path). Existing installs are migrated to unique in ensurePaymentIndexes().
PaymentSchema.index(
  { stripePaymentIntentId: 1 },
  {
    unique: true,
    sparse: true,
    name: "stripe_payment_intent_lookup",
  },
);

PaymentSchema.index(
  { paypalOrderId: 1 },
  {
    unique: true,
    sparse: true,
    name: "paypal_order_lookup",
  },
);

PaymentSchema.index(
  { razorpayOrderId: 1 },
  {
    unique: true,
    sparse: true,
    name: "razorpay_order_lookup",
  },
);

PaymentSchema.index(
  { paystackReference: 1 },
  {
    unique: true,
    sparse: true,
    name: "paystack_reference_lookup",
  },
);

// An invoice can have only one live provider checkout. This closes the
// read-then-create race where concurrent tabs (or a balance change while an old
// session is still captureable) could create independent gateway orders.
// Terminal attempts leave the partial index and unlock the next checkout.
PaymentSchema.index(
  { "gatewayAttempt.key": 1 },
  {
    unique: true,
    name: "active_invoice_gateway_attempt",
    partialFilterExpression: {
      "gatewayAttempt.key": { $type: "string" },
      status: {
        $in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE],
      },
      deletedAt: null,
    },
  },
);

PaymentSchema.index(
  { deletedAt: 1 },
  {
    partialFilterExpression: { deletedAt: { $exists: true } },
    name: "soft_delete_lookup",
  },
);

// Performance indexes
PaymentSchema.index({ createdAt: -1 });
PaymentSchema.index({ version: 1 });
PaymentSchema.index({ syncStatus: 1 });
// { status: 1, dueDate: 1 } is already declared above as the named index
// "payment_status_due_date"; re-declaring it here created a duplicate-index
// warning and a redundant index build.
PaymentSchema.index({ type: 1, status: 1 });
PaymentSchema.index({ paymentMethod: 1, status: 1 });

// Virtual for days overdue
PaymentSchema.virtual("daysOverdue").get(function () {
  if (
    this.status === PaymentStatus.PAID ||
    this.status === PaymentStatus.REFUNDED
  ) {
    return 0;
  }

  const dueDate =
    this.dueDate instanceof Date
      ? this.dueDate
      : this.dueDate
        ? new Date(this.dueDate)
        : null;

  if (!dueDate || Number.isNaN(dueDate.getTime())) {
    return 0;
  }

  const now = new Date();
  if (now <= dueDate) return 0;
  const overdue = now.getTime() - dueDate.getTime();
  return Math.ceil(overdue / (24 * 60 * 60 * 1000));
});

// Note: isOverdue functionality moved to checkIsOverdue() method to avoid naming conflicts

// Virtual for is late (grace period of 5 days)
PaymentSchema.virtual("isLate").get(function () {
  return this.daysOverdue > 5;
});

// Virtual for payment period (for rent payments)
PaymentSchema.virtual("paymentPeriod").get(function () {
  if (this.type !== PaymentType.RENT) return null;

  const dueDate =
    this.dueDate instanceof Date
      ? this.dueDate
      : this.dueDate
        ? new Date(this.dueDate)
        : null;

  if (!dueDate || Number.isNaN(dueDate.getTime())) {
    return null;
  }

  const year = dueDate.getFullYear();
  const month = dueDate.getMonth();
  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  return `${monthNames[month]} ${year}`;
});

// Virtual for formatted amount
PaymentSchema.virtual("formattedAmount").get(function () {
  return formatCurrency(this.amount);
});

// Static method to find pending payments
PaymentSchema.statics.findPending = function () {
  return this.find({
    status: {
      $in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE],
    },
    deletedAt: null,
  });
};

// Static method to find overdue payments
PaymentSchema.statics.findOverdue = function () {
  const now = new Date();
  return this.find({
    status: { $in: [PaymentStatus.PENDING, PaymentStatus.FAILED] },
    dueDate: { $lt: now },
    deletedAt: null,
  });
};

// Static method to find by tenant
PaymentSchema.statics.findByTenant = function (tenantId: string) {
  return this.find({
    tenantId,
    deletedAt: null,
  });
};

// Static method to find by property
PaymentSchema.statics.findByProperty = function (propertyId: string) {
  return this.find({
    propertyId,
    deletedAt: null,
  });
};

// Static method to find by lease
PaymentSchema.statics.findByLease = function (leaseId: string) {
  return this.find({
    leaseId,
    deletedAt: null,
  });
};

// Static method to find by date range
PaymentSchema.statics.findByDateRange = function (
  startDate: Date,
  endDate: Date,
) {
  return this.find({
    dueDate: { $gte: startDate, $lte: endDate },
    deletedAt: null,
  });
};

// Static method to get payment statistics
PaymentSchema.statics.getStatistics = async function (propertyId?: string) {
  const matchStage: any = { deletedAt: null };
  if (propertyId)
    matchStage.propertyId = new mongoose.Types.ObjectId(propertyId);

  const stats = await this.aggregate([
    { $match: matchStage },
    {
      $group: {
        _id: null,
        totalAmount: { $sum: "$amount" },
        completedAmount: {
          $sum: {
            $cond: [{ $eq: ["$status", "paid"] }, "$amount", 0],
          },
        },
        pendingAmount: {
          $sum: {
            $cond: [{ $eq: ["$status", "pending"] }, "$amount", 0],
          },
        },
        overdueAmount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $in: ["$status", ["pending", "failed"]] },
                  { $lt: ["$dueDate", new Date()] },
                ],
              },
              "$amount",
              0,
            ],
          },
        },
        totalCount: { $sum: 1 },
        completedCount: {
          $sum: {
            $cond: [{ $eq: ["$status", "paid"] }, 1, 0],
          },
        },
        pendingCount: {
          $sum: {
            $cond: [{ $eq: ["$status", "pending"] }, 1, 0],
          },
        },
        overdueCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $in: ["$status", ["pending", "failed"]] },
                  { $lt: ["$dueDate", new Date()] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  return (
    stats[0] || {
      totalAmount: 0,
      completedAmount: 0,
      pendingAmount: 0,
      overdueAmount: 0,
      totalCount: 0,
      completedCount: 0,
      pendingCount: 0,
      overdueCount: 0,
    }
  );
};

// Instance method for soft delete
PaymentSchema.methods.softDelete = function () {
  this.deletedAt = new Date();
  return this.save();
};

// Instance method to restore soft deleted payment
PaymentSchema.methods.restore = function () {
  this.deletedAt = null;
  return this.save();
};

// Instance method to mark as paid
PaymentSchema.methods.markAsPaid = function (paymentDate?: Date) {
  this.status = PaymentStatus.PAID;
  this.paidDate = paymentDate || new Date();
  // A PAID payment is fully paid by definition. amountPaid must be set here:
  // the tenant ledger and revenue reports credit amountPaid (not amount), so
  // leaving it at its default 0 would make a payment marked paid via this
  // method credit nothing.
  this.amountPaid = this.amount;
  return this.save();
};

// Instance method to mark as failed
PaymentSchema.methods.markAsFailed = function () {
  this.status = PaymentStatus.FAILED;
  return this.save();
};

// Instance method to refund payment
PaymentSchema.methods.refund = function () {
  if (this.status !== PaymentStatus.PAID) {
    throw new Error("Can only refund paid payments");
  }
  if (this.status === PaymentStatus.REFUNDED) {
    throw new Error("Payment has already been refunded");
  }
  if (
    !this.stripePaymentIntentId &&
    this.paymentMethod === PaymentMethod.CREDIT_CARD
  ) {
    throw new Error(
      "Cannot refund online payment without Stripe payment intent",
    );
  }
  this.status = PaymentStatus.REFUNDED;
  return this.save();
};

// Query middleware to exclude soft deleted documents
PaymentSchema.pre(/^find/, function () {
  // @ts-ignore
  this.find({ deletedAt: null });
});

// ============================================================================
// MIDDLEWARE FOR DATA INTEGRITY AND SYNCHRONIZATION
// ============================================================================

// Pre-save middleware for validation and synchronization
PaymentSchema.pre("save", async function (next) {
  try {
    const isInvoiceLinkedPayment = Boolean(this.invoiceId);

    // Normalize RENT due dates to local midnight so the unique
    // { leaseId, type, dueDate } partial index reliably catches a duplicate
    // charge for the same month, regardless of the time-of-day the creating
    // path happened to set (scheduler, manual entry, import). RENT is the only
    // type in that unique index. Local midnight (not UTC) matches what the
    // schedule generator already emits via new Date(y, m, d), so this never
    // shifts the calendar day across time zones.
    if (this.type === PaymentType.RENT && this.dueDate) {
      const due = new Date(this.dueDate);
      if (!Number.isNaN(due.getTime())) {
        const midnight = new Date(
          due.getFullYear(),
          due.getMonth(),
          due.getDate()
        );
        if (midnight.getTime() !== due.getTime()) {
          this.dueDate = midnight;
        }
      }
    }

    // Capture dirty state for the post-save hook. isModified()/isNew are reset
    // once the write completes, so post("save") reads these from $locals.
    this.$locals.statusModified = this.isModified("status");
    this.$locals.amountPaidModified = this.isModified("amountPaid");
    this.$locals.deletedAtModified = this.isModified("deletedAt");
    this.$locals.wasNew = this.isNew;

    // Update sync status when payment is modified
    if (this.isModified() && !this.isNew) {
      this.syncStatus = "pending";
      this.lastSyncedAt = new Date();
    }

    // Validate tenant exists and has tenant role
    if (this.isModified("tenantId")) {
      const User = mongoose.model("User");
      const tenant = await User.collection.findOne(
        {
          _id: new mongoose.Types.ObjectId(this.tenantId.toString()),
        },
        {
          projection: { _id: 1, role: 1 },
        }
      );

      if (!tenant) {
        return next(new Error("Tenant not found"));
      }

      // Emergency compatibility mode:
      // historical data may reference users whose role is no longer `tenant`.
      // For now, only require that the referenced user exists.
    }

    // Validate property exists
    if (this.isModified("propertyId")) {
      const Property = mongoose.model("Property");
      const property = await Property.collection.findOne(
        {
          _id: new mongoose.Types.ObjectId(this.propertyId.toString()),
        },
        {
          projection: { _id: 1 },
        }
      );

      if (!property && !isInvoiceLinkedPayment) {
        return next(new Error("Property not found"));
      }
    }

    // Enhanced lease validation with date and status checks
    if (this.isModified("leaseId") && this.leaseId) {
      const Lease = mongoose.model("Lease");
      const lease = await Lease.collection.findOne(
        {
          _id: new mongoose.Types.ObjectId(this.leaseId.toString()),
        },
        {
          projection: {
            _id: 1,
            tenantId: 1,
            propertyId: 1,
            startDate: 1,
            endDate: 1,
            status: 1,
          },
        }
      );

      if (!lease) {
        if (!isInvoiceLinkedPayment) {
          return next(new Error("Lease not found"));
        }
      } else if (!isInvoiceLinkedPayment) {
        // Ensure lease belongs to the same tenant and property
        if (lease.tenantId?.toString() !== this.tenantId.toString()) {
          return next(new Error("Lease does not belong to the specified tenant"));
        }

        if (lease.propertyId?.toString() !== this.propertyId.toString()) {
          return next(
            new Error("Lease does not belong to the specified property")
          );
        }

        // Validate payment due date is within lease period
        // Allow security deposit payments (or invoices tagged as security_deposit) to be due before lease start
        let isSecurityDeposit = this.type === PaymentType.SECURITY_DEPOSIT;
        if (!isSecurityDeposit && this.invoiceId) {
          try {
            const InvoiceModel = mongoose.model("Invoice");
            const inv: any = await InvoiceModel.findById(this.invoiceId).select(
              "invoiceNumber lineItems"
            );
            if (inv) {
              const hasSecDep = Array.isArray(inv.lineItems)
                ? inv.lineItems.some((li: any) => li?.type === "security_deposit")
                : false;
              const sdPrefix =
                typeof inv.invoiceNumber === "string" &&
                inv.invoiceNumber.startsWith("SD-");
              isSecurityDeposit = hasSecDep || sdPrefix;
            }
          } catch (e) {
            // ignore invoice lookup failures for validation; fall back to existing rules
          }
        }

        if (!isSecurityDeposit) {
          const leaseStartDate = lease.startDate ? new Date(lease.startDate) : null;
          const leaseEndDate = lease.endDate ? new Date(lease.endDate) : null;

          if (leaseStartDate && leaseEndDate) {
            // Compare at day granularity. The RENT dueDate is normalized to
            // local midnight above, so a charge dated the same day as the lease
            // start (e.g. the first month's rent) must not be rejected merely
            // because the stored lease start carried a time-of-day.
            const startDay = new Date(
              leaseStartDate.getFullYear(),
              leaseStartDate.getMonth(),
              leaseStartDate.getDate()
            );
            const endDay = new Date(
              leaseEndDate.getFullYear(),
              leaseEndDate.getMonth(),
              leaseEndDate.getDate(),
              23,
              59,
              59,
              999
            );

            if (this.dueDate < startDay || this.dueDate > endDay) {
              return next(
                new Error("Payment due date must be within lease period")
              );
            }
          }
        }

        // Validate lease is active for new payments
        if (
          this.isNew &&
          !["active", "pending"].includes(String(lease.status))
        ) {
          return next(new Error("Cannot create payments for inactive leases"));
        }
      }
    }

    // Validate amount consistency
    if ((this.amountPaid ?? 0) > this.amount) {
      return next(new Error("Amount paid cannot exceed total amount"));
    }

    // Validate status transitions using prior state
    if (this.isModified("status") && !this.isNew) {
      const paymentModel = mongoose.model("Payment");
      const existing = (await paymentModel
        .findById(this._id)
        .select("status version")
        .lean()) as { status?: PaymentStatus; version?: number } | null;

      const previousStatus = existing?.status;

      // Check version for optimistic locking
      if (
        existing &&
        existing.version !== undefined &&
        this.version !== existing.version
      ) {
        return next(
          new Error(
            "Payment has been modified by another process. Please refresh and try again.",
          ),
        );
      }

      if (previousStatus) {
        const validTransitions = this.getValidStatusTransitions(previousStatus);
        if (!validTransitions.includes(this.status)) {
          return next(
            new Error(
              `Invalid status transition from ${previousStatus} to ${this.status}`,
            ),
          );
        }
      }

      // NOTE: `version` is the schema's versionKey with optimisticConcurrency
      // enabled — Mongoose increments it on save and rejects stale writers
      // natively (VersionError). Never set it manually: a manual bump breaks
      // the version filter of the very save it rides on. The equality check
      // above only exists to fail earlier with a friendlier message.
    }

    next();
  } catch (error) {
    next(error instanceof Error ? error : new Error("Validation failed"));
  }
});

// Post-save middleware for lease synchronization
PaymentSchema.post("save", async function (doc) {
  try {
    // Read the dirty flags captured in pre-save ($locals persists across the
    // save; doc.isModified()/isNew are already reset by this point).
    const significant =
      doc.$locals.statusModified ||
      doc.$locals.amountPaidModified ||
      doc.$locals.deletedAtModified ||
      doc.$locals.wasNew;

    // Only sync payments that are tied to a lease.
    if (significant && doc.leaseId) {
      // Import the synchronization service dynamically to avoid circular deps
      const { LeasePaymentSynchronizer } =
        await import("../lib/services/lease-payment-synchronizer.service");
      const synchronizer = new LeasePaymentSynchronizer();

      // Trigger async synchronization (don't await to avoid blocking the write).
      // skipValidation: this is a best-effort background refresh of derived
      // fields, not a place to enforce lease-period validation.
      synchronizer
        .syncLeaseWithPayments(doc.leaseId.toString(), { skipValidation: true })
        .catch((error) => {
          console.error("Payment sync failed:", error);
        });
    }
  } catch (error) {
    console.error("Post-save sync trigger failed:", error);
  }
});

// Post-delete middleware for cleanup. Mongoose 8 removed document `remove()`;
// hard deletes now flow through query middleware. findByIdAndDelete and
// findOneAndDelete both resolve here with the removed document. Soft deletes
// go through save() and are handled by the post("save") hook above.
PaymentSchema.post("findOneAndDelete", async function (doc: any) {
  try {
    if (!doc || !doc.leaseId) return;

    const { LeasePaymentSynchronizer } =
      await import("../lib/services/lease-payment-synchronizer.service");
    const synchronizer = new LeasePaymentSynchronizer();

    synchronizer
      .syncLeaseWithPayments(doc.leaseId.toString(), { skipValidation: true })
      .catch((error) => {
        console.error("Payment removal sync failed:", error);
      });
  } catch (error) {
    console.error("Post-delete sync trigger failed:", error);
  }
});

// ============================================================================
// INSTANCE METHODS
// ============================================================================

// Method to get valid status transitions for current payment
PaymentSchema.methods.getValidStatusTransitions = function (
  fromStatus?: PaymentStatus,
): PaymentStatus[] {
  const currentStatus = fromStatus || this.status;

  switch (currentStatus) {
    case PaymentStatus.PENDING:
      return [
        PaymentStatus.PAID,
        PaymentStatus.PARTIAL,
        PaymentStatus.OVERDUE,
        PaymentStatus.CANCELLED,
        PaymentStatus.FAILED,
      ];

    case PaymentStatus.PARTIAL:
      return [
        PaymentStatus.PAID,
        PaymentStatus.OVERDUE,
        PaymentStatus.CANCELLED,
      ];

    case PaymentStatus.OVERDUE:
      return [
        PaymentStatus.PAID,
        PaymentStatus.PARTIAL,
        PaymentStatus.CANCELLED,
      ];

    case PaymentStatus.PAID:
      return [PaymentStatus.REFUNDED];

    case PaymentStatus.FAILED:
      return [PaymentStatus.PENDING, PaymentStatus.CANCELLED];

    case PaymentStatus.CANCELLED:
      return [PaymentStatus.PENDING];

    case PaymentStatus.REFUNDED:
      return [];

    default:
      return [];
  }
};

// Method to check if payment is overdue (renamed to avoid conflict with virtual)
PaymentSchema.methods.checkIsOverdue = function (): boolean {
  return (
    this.dueDate < new Date() &&
    this.status === PaymentStatus.PENDING &&
    (this.amountPaid || 0) < this.amount
  );
};

// Method to calculate remaining amount
PaymentSchema.methods.getRemainingAmount = function (): number {
  return Math.max(0, this.amount - (this.amountPaid || 0));
};

// Method to check if payment is fully paid
PaymentSchema.methods.isFullyPaid = function (): boolean {
  return (this.amountPaid || 0) >= this.amount;
};

// Create and export the model
// In development, refresh the model to pick up schema hook changes during
// hot reload. This avoids stale pre-save validation logic.
if (process.env.NODE_ENV !== "production" && mongoose.models?.Payment) {
  delete mongoose.models.Payment;
}

const Payment: Model<IPayment> =
  (mongoose.models?.Payment as Model<IPayment>) ||
  mongoose.model<IPayment>("Payment", PaymentSchema);

// Per-gateway transaction reference keys that must be unique (one Payment per
// charge). Named to match the schema-declared indexes above.
const gatewayUniqueIndexes: Array<{
  spec: Record<string, 1>;
  name: string;
}> = [
  { spec: { stripePaymentIntentId: 1 }, name: "stripe_payment_intent_lookup" },
  { spec: { paypalOrderId: 1 }, name: "paypal_order_lookup" },
  { spec: { razorpayOrderId: 1 }, name: "razorpay_order_lookup" },
  { spec: { paystackReference: 1 }, name: "paystack_reference_lookup" },
];

// Ensure a unique+sparse index on `spec`, migrating any legacy non-unique index
// on the same key. Degrades gracefully: if duplicate values already exist the
// unique index cannot be built, so it is skipped (with a clear log) rather than
// throwing and breaking the payment flow.
async function ensureUniqueSparseIndex(
  collection: any,
  spec: Record<string, 1>,
  name: string,
): Promise<void> {
  const keyStr = JSON.stringify(spec);
  try {
    const existing = await collection.indexes();
    const matches = existing.filter(
      (i: any) => JSON.stringify(i.key) === keyStr,
    );
    if (matches.length === 1 && matches[0].unique && matches[0].sparse) {
      return; // already correct
    }
    for (const m of matches) {
      if (m.name !== "_id_") {
        await collection.dropIndex(m.name).catch(() => {});
      }
    }
    await collection.createIndex(spec, { unique: true, sparse: true, name });
  } catch (error) {
    const code = (error as any)?.code;
    const codeName = (error as any)?.codeName;
    if (code === 11000 || codeName === "DuplicateKey") {
      console.error(
        `ensurePaymentIndexes: duplicate values exist on ${keyStr}; unique index "${name}" NOT created. Deduplicate these gateway ids, then retry.`,
      );
      return;
    }
    console.error(
      `ensurePaymentIndexes: failed to ensure unique index "${name}" on ${keyStr}:`,
      (error as Error).message,
    );
    throw error;
  }
}

async function ensureActiveGatewayAttemptIndex(collection: any): Promise<void> {
  const spec = { "gatewayAttempt.key": 1 };
  const name = "active_invoice_gateway_attempt";
  const partialFilterExpression = {
    "gatewayAttempt.key": { $type: "string" },
    status: {
      $in: [PaymentStatus.PENDING, PaymentStatus.OVERDUE],
    },
    deletedAt: null,
  };

  try {
    const existing = await collection.indexes();
    const current = existing.find((index: any) => index.name === name);
    if (
      current?.unique &&
      current?.partialFilterExpression &&
      JSON.stringify(current.key) === JSON.stringify(spec) &&
      JSON.stringify(current.partialFilterExpression) ===
        JSON.stringify(partialFilterExpression)
    ) {
      return;
    }
    if (current) await collection.dropIndex(name);
    await collection.createIndex(spec, {
      unique: true,
      name,
      partialFilterExpression,
    });
  } catch (error) {
    console.error(
      `ensurePaymentIndexes: failed to ensure unique index "${name}":`,
      (error as Error).message,
    );
    throw error;
  }
}

let ensureIndexesPromise: Promise<void> | null = null;

export async function ensurePaymentIndexes(): Promise<void> {
  if (ensureIndexesPromise) {
    return ensureIndexesPromise;
  }

  ensureIndexesPromise = (async () => {
    if (mongoose.connection.readyState !== 1) {
      await new Promise<void>((resolve, reject) => {
        mongoose.connection.once("connected", () => resolve());
        mongoose.connection.once("error", (error) => reject(error));
      });
    }

    const collection = mongoose.connection.collection("payments");

    // Retire the old rent-obligation uniqueness key: it rejected a second
    // legitimate same-day partial rent receipt (E11000) — including receipts
    // for money a gateway had already captured. Charge idempotency now lives
    // on Invoice (unique_invoice_period_per_lease).
    try {
      await collection.dropIndex("unique_lease_payment_per_due_date");
      console.log(
        "ensurePaymentIndexes: dropped obsolete unique_lease_payment_per_due_date index",
      );
    } catch (dropError) {
      const dropMessage = (dropError as Error).message || "";
      if (
        !dropMessage.includes("not found") &&
        (dropError as { codeName?: string })?.codeName !== "IndexNotFound"
      ) {
        console.error(
          "Failed to drop obsolete unique_lease_payment_per_due_date index:",
          dropError,
        );
      }
    }

    // Ensure the per-gateway transaction ids are unique, migrating legacy
    // non-unique indexes on existing databases.
    for (const { spec, name } of gatewayUniqueIndexes) {
      await ensureUniqueSparseIndex(collection, spec, name);
    }

    await ensureActiveGatewayAttemptIndex(collection);
  })().catch((error) => {
    console.error("Failed to ensure payment indexes:", error);
    ensureIndexesPromise = null;
    throw error;
  });

  await ensureIndexesPromise;
}

export default Payment;
