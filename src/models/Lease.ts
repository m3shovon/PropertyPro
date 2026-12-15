import mongoose, { Schema, Model } from "mongoose";
import {
  ILease,
  LeaseStatus,
  ILeaseTerms,
  ILeasePaymentConfig,
  ILateFeeConfig,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  InvoiceStatus,
} from "@/types";
import { isTenantAccessRole } from "@/lib/model-access";
import { calculateLeaseDurationMonths } from "@/lib/billing/date-algorithms";
import {
  ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES,
  getEndedLeaseCutoff,
  isLeaseStatusTransitionAllowed,
  shouldSynchronizeLeaseOccupancy,
} from "@/lib/leases/lifecycle-algorithms";
import {
  generateLeaseNumber,
  LEASE_NUMBER_PATTERN,
} from "@/lib/leases/lease-number";

// Late Fee Configuration subdocument schema (reused from Payment model)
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
  { _id: false }
);

// Lease Payment Configuration subdocument schema
const LeasePaymentConfigSchema = new Schema<ILeasePaymentConfig>(
  {
    rentDueDay: {
      type: Number,
      required: [true, "Rent due day is required"],
      min: [1, "Rent due day must be between 1 and 31"],
      max: [31, "Rent due day must be between 1 and 31"],
      default: 1,
    },
    lateFeeConfig: {
      type: LateFeeConfigSchema,
      required: [true, "Late fee configuration is required"],
    },
    acceptedPaymentMethods: {
      type: [String],
      enum: Object.values(PaymentMethod),
      default: [PaymentMethod.BANK_TRANSFER, PaymentMethod.CREDIT_CARD],
      validate: {
        validator: function (methods: PaymentMethod[]) {
          return methods.length > 0;
        },
        message: "At least one payment method must be accepted",
      },
    },
    autoCreatePayments: {
      type: Boolean,
      default: false,
    },
    prorationEnabled: {
      type: Boolean,
      default: true,
    },
    advancePaymentMonths: {
      type: Number,
      min: [0, "Advance payment months cannot be negative"],
      max: [
        0,
        "Advance payment months are not supported; use the canonical monthly invoice schedule",
      ],
      default: 0,
    },
    autoGenerateInvoices: {
      type: Boolean,
      default: true,
    },
    autoEmailInvoices: {
      type: Boolean,
      default: false,
    },
    enableCommunicationAutomation: {
      type: Boolean,
      default: true,
    },
    prorationMethod: {
      type: String,
      enum: ["daily", "calendar", "banking"],
      default: "daily",
    },
    roundingMethod: {
      type: String,
      enum: ["round", "floor", "ceil"],
      default: "round",
    },
    minimumProrationCharge: {
      type: Number,
      min: [0, "Minimum proration charge cannot be negative"],
      default: 0,
    },
  },
  { _id: false }
);

// Lease Terms subdocument schema
const LeaseTermsSchema = new Schema<ILeaseTerms>(
  {
    rentAmount: {
      type: Number,
      required: [true, "Rent amount is required"],
      min: [0, "Rent amount cannot be negative"],
      max: [100000, "Rent amount cannot exceed $100,000"],
    },
    securityDeposit: {
      type: Number,
      required: [true, "Security deposit is required"],
      min: [0, "Security deposit cannot be negative"],
      max: [50000, "Security deposit cannot exceed $50,000"],
    },
    lateFee: {
      type: Number,
      required: [true, "Late fee is required"],
      min: [0, "Late fee cannot be negative"],
      max: [1000, "Late fee cannot exceed $1,000"],
    },
    petDeposit: {
      type: Number,
      min: [0, "Pet deposit cannot be negative"],
      max: [5000, "Pet deposit cannot exceed $5,000"],
    },
    utilities: {
      type: [String],
      default: [],
      validate: {
        validator: function (utilities: string[]) {
          const validUtilities = [
            "electricity",
            "gas",
            "water",
            "sewer",
            "trash",
            "internet",
            "cable",
            "heating",
            "cooling",
            "landscaping",
          ];
          return utilities.every((utility) => validUtilities.includes(utility));
        },
        message: "Invalid utility type",
      },
    },
    restrictions: {
      type: [String],
      default: [],
      validate: {
        validator: function (restrictions: string[]) {
          return restrictions.length <= 20;
        },
        message: "Cannot have more than 20 restrictions",
      },
    },
    paymentConfig: {
      type: LeasePaymentConfigSchema,
    },
  },
  { _id: false }
);

// Renewal Options subdocument schema
const RenewalOptionsSchema = new Schema(
  {
    available: {
      type: Boolean,
      default: false,
    },
    terms: {
      type: String,
      trim: true,
      maxlength: [1000, "Renewal terms cannot exceed 1000 characters"],
    },
  },
  { _id: false }
);

const LeaseSchema = new Schema<ILease>(
  {
    leaseNumber: {
      type: String,
      required: [true, "Lease number is required"],
      // Immutable only once a number exists. A plain `immutable: true`
      // silently discarded the pre-validate backfill on documents created
      // before lease numbers existed, so every save on such a lease —
      // terminate, expire, archive, edit — failed with "Lease number is
      // required" and no way out of it.
      immutable: function (this: { leaseNumber?: string | null }) {
        return Boolean(this.leaseNumber);
      },
      trim: true,
      uppercase: true,
      match: [LEASE_NUMBER_PATTERN, "Invalid lease number format"],
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: [true, "Property ID is required"],
    },
    unitId: {
      type: Schema.Types.ObjectId,
      required: [true, "Unit ID is required"],
      validate: {
        validator: async function (unitId: any) {
          if (!this.isNew && !this.isModified("unitId") && !this.isModified("propertyId")) {
            return true;
          }
          // Validate that the unit exists within the specified property's embedded units array
          try {
            const property = await mongoose
              .model("Property")
              .findById(this.propertyId)
              .select("units._id");
            if (!property) {
              return false;
            }

            // Check if the unit exists in the embedded units array
            const unitExists = property.units.some(
              (unit: any) =>
                unit._id && unit._id.toString() === unitId.toString()
            );

            return unitExists;
          } catch (error) {
            return false;
          }
        },
        message: "Unit must exist within the specified property's units array",
      },
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Tenant ID is required"],
    },
    // Set when the lease was drafted from an application, so the application
    // can show the lease it produced and the lease can show the screening
    // behind it. Absent on leases keyed in directly, hence the sparse index.
    applicationId: {
      type: Schema.Types.ObjectId,
      ref: "Application",
    },
    startDate: {
      type: Date,
      required: [true, "Lease start date is required"],
    },
    endDate: {
      type: Date,
      required: [true, "Lease end date is required"],
      validate: {
        validator: function (date: Date) {
          return date > this.startDate;
        },
        message: "End date must be after start date",
      },
    },
    status: {
      type: String,
      enum: Object.values(LeaseStatus),
      default: LeaseStatus.DRAFT,
      required: [true, "Lease status is required"],
    },
    paymentStatus: {
      type: String,
      enum: ["current", "pending", "overdue"],
      default: "pending",
      index: true,
    },
    terms: {
      type: LeaseTermsSchema,
      required: [true, "Lease terms are required"],
    },
    documents: {
      type: [String],
      default: [],
      validate: {
        validator: function (docs: string[]) {
          return docs.length <= 10;
        },
        message: "Cannot have more than 10 documents",
      },
    },
    signedDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field
          return date >= this.createdAt;
        },
        message: "Signed date cannot be before lease creation",
      },
    },
    renewalOptions: {
      type: RenewalOptionsSchema,
      default: { available: false },
    },
    signedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    signatureData: {
      type: String,
      trim: true,
    },
    signatureIpAddress: {
      type: String,
      trim: true,
    },
    terminatedDate: {
      type: Date,
    },
    terminatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    terminationReason: {
      type: String,
      trim: true,
      maxlength: [500, "Termination reason cannot exceed 500 characters"],
    },
    terminationNotice: {
      type: String,
      trim: true,
      maxlength: [2000, "Termination notice cannot exceed 2000 characters"],
    },
    renewedLeaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
    },
    parentLeaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [2000, "Notes cannot exceed 2000 characters"],
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: function (doc, ret) {
        delete (ret as { __v?: number }).__v;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  }
);

// Indexes for performance
LeaseSchema.index({ propertyId: 1 });
LeaseSchema.index({ tenantId: 1 });
// Sparse: only leases drafted from an application carry the field, and the
// lookup is always "which lease did this application produce?".
LeaseSchema.index({ applicationId: 1 }, { sparse: true });
LeaseSchema.index({ status: 1 });
LeaseSchema.index({ startDate: 1 });
LeaseSchema.index({ endDate: 1 });
LeaseSchema.index({ signedDate: 1 });
LeaseSchema.index({ deletedAt: 1 });
LeaseSchema.index({ archivedAt: 1 });
LeaseSchema.index({ createdAt: -1 });
LeaseSchema.index(
  { leaseNumber: 1 },
  {
    unique: true,
    name: "unique_lease_number",
    partialFilterExpression: { leaseNumber: { $type: "string" } },
  }
);

// Compound indexes for common queries
LeaseSchema.index({ propertyId: 1, status: 1 });
LeaseSchema.index({ tenantId: 1, status: 1 });
LeaseSchema.index({ status: 1, endDate: 1 });
// Unit reservation/overlap checks and the unit occupancy policy all query by
// (propertyId, unitId, status) — the hottest lease lookup outside list pages.
LeaseSchema.index({ propertyId: 1, unitId: 1, status: 1 });

// Virtual for lease duration in days
LeaseSchema.virtual("durationDays").get(function () {
  const getValue = (field: string) => this.get(field);

  const rawStart = getValue("startDate");
  const rawEnd = getValue("endDate");

  if (!rawStart || !rawEnd) {
    return null;
  }

  const toDate = (value: unknown): Date | null => {
    if (!value) return null;
    if (value instanceof Date) return value;
    if (typeof value === "string" || typeof value === "number") {
      const parsed = new Date(value);
      return isNaN(parsed.getTime()) ? null : parsed;
    }
    if (
      typeof value === "object" &&
      value !== null &&
      "getTime" in (value as Record<string, unknown>) &&
      typeof (value as { getTime: unknown }).getTime === "function"
    ) {
      return new Date((value as { getTime: () => number }).getTime());
    }
    return null;
  };

  const startDate = toDate(rawStart);
  const endDate = toDate(rawEnd);

  if (!startDate || !endDate) {
    return null;
  }

  const duration = endDate.getTime() - startDate.getTime();
  return Math.ceil(duration / (24 * 60 * 60 * 1000));
});

// Virtual for lease duration in months
LeaseSchema.virtual("durationMonths").get(function () {
  return calculateLeaseDurationMonths(this.startDate, this.endDate);
});

// Virtual for days remaining
LeaseSchema.virtual("daysRemaining").get(function () {
  const now = new Date();
  if (now > this.endDate) return 0;
  const remaining = this.endDate.getTime() - now.getTime();
  return Math.ceil(remaining / (24 * 60 * 60 * 1000));
});

// Virtual for lease progress percentage
LeaseSchema.virtual("progressPercentage").get(function () {
  const now = new Date();
  const total = this.endDate.getTime() - this.startDate.getTime();
  const elapsed = Math.min(now.getTime() - this.startDate.getTime(), total);
  return Math.max(0, Math.min(100, (elapsed / total) * 100));
});

// Virtual for monthly rent
LeaseSchema.virtual("monthlyRent").get(function () {
  return typeof this.terms?.rentAmount === "number"
    ? this.terms.rentAmount
    : null;
});

// Virtual for total lease value
LeaseSchema.virtual("totalValue").get(function () {
  if (typeof this.terms?.rentAmount !== "number") {
    return null;
  }

  if (typeof this.durationMonths !== "number") {
    return null;
  }

  return this.terms.rentAmount * this.durationMonths;
});

// Static method to find active leases
LeaseSchema.statics.findActive = function () {
  return this.find({
    status: LeaseStatus.ACTIVE,
    deletedAt: null,
  });
};

// Static method to find expiring leases
LeaseSchema.statics.findExpiring = function (days: number = 30) {
  const futureDate = new Date();
  futureDate.setDate(futureDate.getDate() + days);

  return this.find({
    status: LeaseStatus.ACTIVE,
    endDate: { $lte: futureDate },
    deletedAt: null,
  });
};

// Static method to find by property
LeaseSchema.statics.findByProperty = function (propertyId: string) {
  return this.find({
    propertyId,
    deletedAt: null,
  });
};

// Static method to find by tenant
LeaseSchema.statics.findByTenant = function (tenantId: string) {
  return this.find({
    tenantId,
    deletedAt: null,
  });
};

// Instance method for soft delete
LeaseSchema.methods.softDelete = function () {
  this.deletedAt = new Date();
  return this.save();
};

// Instance method to restore soft deleted lease
LeaseSchema.methods.restore = function () {
  this.deletedAt = null;
  return this.save();
};

// Instance method to activate lease
LeaseSchema.methods.activate = async function () {
  const { leaseLifecycleDAL } = await import("@/lib/dal/lease-lifecycle.dal");
  return (await leaseLifecycleDAL.activateLease(String(this._id))).lease;
};

// Instance method to terminate lease
LeaseSchema.methods.terminate = function (
  userId: string,
  terminationDate: Date,
  reason: string,
  notice?: string
) {
  return import("@/lib/dal/lease-lifecycle.dal").then(
    ({ leaseLifecycleDAL }) =>
      leaseLifecycleDAL
        .terminateLease(String(this._id), {
          actorId: userId,
          terminationDate,
          reason,
          notice,
        })
        .then((result) => result.lease)
  );
};

// Instance method to expire lease
LeaseSchema.methods.expire = async function () {
  const { leaseLifecycleDAL } = await import("@/lib/dal/lease-lifecycle.dal");
  return (await leaseLifecycleDAL.expireLease(String(this._id))).lease;
};

// Instance method to sign lease
LeaseSchema.methods.sign = function (
  userId: string,
  signature: string,
  ipAddress?: string
) {
  return import("@/lib/dal/lease-lifecycle.dal").then(
    ({ leaseLifecycleDAL }) =>
      leaseLifecycleDAL
        .signLease(String(this._id), {
          actorId: userId,
          signature,
          ipAddress,
        })
        .then((result) => result.lease)
  );
};

// Query middleware to exclude soft deleted documents
LeaseSchema.pre(/^find/, function (this: any) {
  this.find({ deletedAt: null });
});

// Generate a stable, human-readable identifier before validation. The atomic
// year counter keeps concurrent creates unique; gaps are acceptable when a
// later validation/transaction aborts, but a number is never reused.
LeaseSchema.pre("validate", async function () {
  if (!this.leaseNumber) {
    this.leaseNumber = await generateLeaseNumber(this.createdAt ?? new Date());
  }
});

// Pre-save middleware for validation
LeaseSchema.pre("save", async function (next) {
  const session = this.$session?.() ?? null;
  // Capture dirty state for the post-save hook. Mongoose resets
  // isModified()/isNew once the write completes, so post("save") cannot read
  // them directly — persist them on $locals (per-document, non-persisted).
  this.$locals.statusModified = this.isModified("status");
  this.$locals.termsModified = this.isModified("terms");
  this.$locals.wasNew = this.isNew;
  this.$locals.occupancyModified =
    this.isNew ||
    this.isModified("status") ||
    this.isModified("propertyId") ||
    this.isModified("unitId") ||
    this.isModified("tenantId");

  // Validate property exists
  if (this.isModified("propertyId")) {
    const Property = mongoose.model("Property");
    const property = this.$locals?.occupancyModified
      ? await Property.findById(this.propertyId).session(session)
      : null;

    if (!property) {
      return next(new Error("Property not found"));
    }
  }

  // Validate tenant exists and has tenant role
  if (this.isModified("tenantId")) {
    const User = mongoose.model("User");
    const tenant = await User.findById(this.tenantId)
      .select("role")
      .session(session);

    if (!tenant || !(await isTenantAccessRole(tenant.role))) {
      return next(
        new Error("Tenant not found or user does not have tenant role")
      );
    }
  }

  if (!this.isNew && this.isModified("status")) {
    const existing = await mongoose
      .model("Lease")
      .findById(this._id)
      .select("status")
      .session(session);
    if (
      existing?.status &&
      !isLeaseStatusTransitionAllowed(existing.status, this.status)
    ) {
      return next(
        new Error(
          `Invalid lease status transition from ${existing.status} to ${this.status}`
        )
      );
    }
  }

  // A unit is reserved by active, pending, and pending-signature leases. Run
  // this check when status changes too; otherwise a draft could be activated
  // or signed without re-checking dates that were valid when it was created.
  const reservesUnit = [
    LeaseStatus.ACTIVE,
    LeaseStatus.PENDING,
    LeaseStatus.PENDING_SIGNATURE,
  ].includes(this.status);
  if (
    reservesUnit &&
    (this.isModified("startDate") ||
      this.isModified("endDate") ||
      this.isModified("propertyId") ||
      this.isModified("unitId") ||
      this.isModified("status"))
  ) {
    const overlappingLease = await mongoose
      .model("Lease")
      .findOne({
        propertyId: this.propertyId,
        unitId: this.unitId,
        _id: { $ne: this._id },
        status: {
          $in: [
            LeaseStatus.ACTIVE,
            LeaseStatus.PENDING,
            LeaseStatus.PENDING_SIGNATURE,
          ],
        },
        startDate: { $lte: this.endDate },
        endDate: { $gte: this.startDate },
        deletedAt: null,
      })
      .session(session);

    if (overlappingLease) {
      return next(
        new Error("Lease dates overlap with existing lease for this unit")
      );
    }
  }

  next();
});

// Post-save middleware to update unit + property status and run status cascades
LeaseSchema.post("save", async function () {
  try {
    const session = this.$session?.() ?? null;
    const shouldSyncOccupancy = shouldSynchronizeLeaseOccupancy(
      this.status,
      Boolean(this.$locals?.occupancyModified)
    );

    if (shouldSyncOccupancy) {
      const Property = mongoose.model("Property");
      const property = await Property.findById(this.propertyId).session(session);
      if (!property) {
        throw new Error("Property not found while synchronizing lease occupancy");
      }
      // Find the specific unit in the embedded units array
      const unit = this.unitId
        ? property.units?.find(
            (u: any) => u?._id?.toString?.() === this.unitId?.toString?.()
          )
        : null;

      if (unit) {
        // Update unit status based on lease status
        if (this.status === LeaseStatus.ACTIVE) {
          unit.status = "occupied";
          unit.currentTenantId = this.tenantId;
          unit.currentLeaseId = this._id;
        } else if (
          this.status === LeaseStatus.TERMINATED ||
          this.status === LeaseStatus.EXPIRED
        ) {
          // Only release the unit if this lease still owns the back-reference.
          // Never clear a newer lease's occupancy when repairing stale data or
          // processing delayed termination/expiry work.
          if (
            unit.currentLeaseId?.toString?.() === this._id?.toString?.()
          ) {
            unit.status = "available";
            unit.currentTenantId = undefined;
            unit.currentLeaseId = undefined;
          }
        }
      }

      // Recompute the property-level rollup status from unit statuses so it
      // never drifts from actual unit occupancy.
      if (
        typeof (property as any)?.calculatePropertyStatus === "function" &&
        Array.isArray(property.units) &&
        property.units.length > 0
      ) {
        property.status = (property as any).calculatePropertyStatus();
      }

      // Save the property with updated unit/status information
      await property.save({ session: session ?? undefined });
    }

    // Run status-change side-effects (payment/invoice cancellation, tenant
    // sync). Gated on the pre-save $locals flag because isModified() is reset.
    if (this.$locals?.statusModified) {
      await this.handleLeaseStatusSideEffects({
        session: session ?? undefined,
      });
    }
  } catch (error) {
    console.error(
      `Lease post-save hook failed for lease ${this._id}:`,
      error
    );
    throw error;
  }
});

// Handle side-effects when a lease's status changes: cancel future unpaid
// payments/invoices on termination/expiry, propagate rent changes, and keep
// the tenant profile's move-in/out dates in sync with residency.
LeaseSchema.methods.handleLeaseStatusSideEffects = async function (
  options: { session?: mongoose.ClientSession } = {}
) {
  try {
    const Payment = mongoose.model("Payment");
    const Invoice = mongoose.model("Invoice");
    const now = new Date();
    const session = options.session;

    if (
      this.status === LeaseStatus.TERMINATED ||
      this.status === LeaseStatus.EXPIRED
    ) {
      const reason = `Cancelled due to lease ${this.status.toLowerCase()}`;
      // Effective end of obligations: the termination date (or the lease's
      // natural end on expiry). Charges due on/before this stay owed — including
      // notice-period and past-due rent — only later charges are voided.
      const cutoff = getEndedLeaseCutoff(
        this.status,
        this.terminatedDate,
        this.endDate,
        now
      );

      // Cancel unpaid payments due beyond the cutoff. OVERDUE is included
      // alongside PENDING/FAILED: if expiry runs late (e.g. the cron was down),
      // a post-end charge may already have flipped to OVERDUE, and it must still
      // be voided — the former tenant is not liable for a period after the lease
      // ended, regardless of the status label.
      await Payment.updateMany(
        {
          leaseId: this._id,
          status: {
            $in: [
              PaymentStatus.PENDING,
              PaymentStatus.FAILED,
              PaymentStatus.OVERDUE,
            ],
          },
          dueDate: { $gt: cutoff },
          deletedAt: null,
        },
        {
          status: PaymentStatus.CANCELLED,
          notes: reason,
          lastSyncedAt: now,
          syncStatus: "synced",
        },
        { session }
      );

      // Cancel unpaid invoices due beyond the cutoff so a former tenant does not
      // keep accruing rent. Past-due balances for periods WITHIN the lease stay
      // owed. OVERDUE is included for the same late-expiry reason as above. Zero
      // the balance so outstanding-amount queries (which filter on
      // balanceRemaining) stop counting these voided charges. For PARTIAL
      // invoices this preserves amountPaid, paymentIds, and payment history;
      // only the unpaid remainder is voided.
      await Invoice.updateMany(
        {
          leaseId: this._id,
          status: {
            $in: ENDED_LEASE_CANCELLABLE_INVOICE_STATUSES,
          },
          balanceRemaining: { $gt: 0 },
          dueDate: { $gt: cutoff },
          deletedAt: null,
        },
        { $set: { status: InvoiceStatus.CANCELLED, balanceRemaining: 0 } },
        { session }
      );

      const { tenantIdentityDAL } = await import(
        "@/lib/dal/tenant-identity.dal"
      );
      await tenantIdentityDAL.recordLeaseEnded(
        {
          _id: this._id,
          tenantId: this.tenantId,
          startDate: this.startDate,
          endDate: this.endDate,
          terminatedDate: this.terminatedDate,
          status: this.status as LeaseStatus,
        },
        session
      );
    } else if (this.status === LeaseStatus.ACTIVE) {
      const { tenantIdentityDAL } = await import(
        "@/lib/dal/tenant-identity.dal"
      );
      await tenantIdentityDAL.recordLeaseActivated(
        {
          _id: this._id,
          tenantId: this.tenantId,
          startDate: this.startDate,
        },
        session
      );

      // Update pending rent payment amounts if lease terms changed. Guard on a
      // real number: `amount: undefined` is stripped by Mongoose, so a lease
      // saved without terms would quietly touch lastSyncedAt and leave the
      // amount stale rather than failing loudly.
      const nextRentAmount = this.terms?.rentAmount;
      if (this.$locals?.termsModified && typeof nextRentAmount === "number") {
        await Payment.updateMany(
          {
            leaseId: this._id,
            status: PaymentStatus.PENDING,
            type: PaymentType.RENT,
            deletedAt: null,
          },
          {
            amount: nextRentAmount,
            lastSyncedAt: now,
            syncStatus: "synced",
          },
          { session }
        );
      }
    }
  } catch (error) {
    console.error(
      `Lease status side-effects failed for lease ${this._id} (status ${this.status}):`,
      error
    );
    throw error;
  }
};

// Create and export the model
const Lease: Model<ILease> =
  mongoose.models?.Lease || mongoose.model<ILease>("Lease", LeaseSchema);

let ensureLeaseIndexesPromise: Promise<void> | null = null;

async function createLeaseNumberIndex(): Promise<void> {
  await mongoose.connection.collection("leases").createIndex(
    { leaseNumber: 1 },
    {
      unique: true,
      name: "unique_lease_number",
      partialFilterExpression: { leaseNumber: { $type: "string" } },
    }
  );
}

/** Ensure the human-readable lease number remains a database-level invariant. */
export async function ensureLeaseIndexes(): Promise<void> {
  if (ensureLeaseIndexesPromise) {
    return ensureLeaseIndexesPromise;
  }

  ensureLeaseIndexesPromise = (async () => {
    if (mongoose.connection.readyState !== 1) {
      await new Promise<void>((resolve, reject) => {
        mongoose.connection.once("connected", () => resolve());
        mongoose.connection.once("error", (error) => reject(error));
      });
    }

    try {
      await createLeaseNumberIndex();
    } catch (error) {
      const code = (error as { code?: number })?.code;
      const codeName = (error as { codeName?: string })?.codeName;
      if (code === 85 || code === 86) {
        await mongoose.connection
          .collection("leases")
          .dropIndex("unique_lease_number")
          .catch(() => undefined);
        await createLeaseNumberIndex();
        return;
      }
      if (code === 11000 || codeName === "DuplicateKey") {
        console.error(
          "ensureLeaseIndexes: duplicate lease numbers exist; run RECONCILE_ONLY=leasenumbers before retrying"
        );
        return;
      }
      throw error;
    }
  })().catch((error) => {
    console.error("Failed to ensure lease indexes:", error);
  });

  await ensureLeaseIndexesPromise;
}

export default Lease;
