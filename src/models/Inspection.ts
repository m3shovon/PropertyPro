import mongoose, { Schema, Model } from "mongoose";
import { IInspection, IInspectionItem, InspectionType } from "@/types";
import { resolveAccessProfileForValidation } from "@/lib/model-access";

/**
 * These pre-save guards reject bad *input* (a lease from another property, a
 * past date), not server faults. A bare Error falls through handleApiError to a
 * 500; tagging it keeps the response a 400 so the form reports a fixable
 * mistake instead of an outage.
 */
function validationError(message: string): Error {
  const error = new Error(message) as Error & { statusCode?: number };
  error.statusCode = 400;
  return error;
}

/**
 * `scheduledDate` comes from a `datetime-local` input, which only has minute
 * granularity — so "the earliest minute the picker offers" is already a second
 * or two in the past by the time the request lands. Tolerate the current minute
 * rather than rejecting a value the UI itself presented as valid.
 */
const PAST_DATE_TOLERANCE_MS = 60_000;

// Inspection Item Schema
const InspectionItemSchema = new Schema<IInspectionItem>({
  room: {
    type: String,
    required: [true, "Room is required"],
    trim: true,
    maxlength: [100, "Room name too long"],
  },
  item: {
    type: String,
    required: [true, "Item is required"],
    trim: true,
    maxlength: [200, "Item description too long"],
  },
  condition: {
    type: String,
    required: [true, "Condition is required"],
    enum: ["excellent", "good", "fair", "poor", "damaged"],
  },
  notes: {
    type: String,
    trim: true,
    maxlength: [1000, "Notes too long"],
  },
  photos: {
    type: [String],
    default: [],
    validate: {
      validator: function (photos: string[]) {
        return photos.length <= 10;
      },
      message: "Cannot have more than 10 photos per item",
    },
  },
  requiresAttention: {
    type: Boolean,
    default: false,
  },
});

// Signature Schema
const SignatureSchema = new Schema({
  signedAt: {
    type: Date,
    required: [true, "Signature date is required"],
    default: Date.now,
  },
  signature: {
    type: String,
    required: [true, "Signature data is required"],
  },
  ipAddress: {
    type: String,
    trim: true,
  },
});

// Main Inspection Schema
const InspectionSchema = new Schema<IInspection>(
  {
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: [true, "Property ID is required"],
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    leaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
    },
    type: {
      type: String,
      enum: Object.values(InspectionType),
      required: [true, "Inspection type is required"],
    },
    status: {
      type: String,
      enum: ["scheduled", "in_progress", "completed", "cancelled"],
      default: "scheduled",
      required: [true, "Inspection status is required"],
    },
    scheduledDate: {
      type: Date,
      required: [true, "Scheduled date is required"],
    },
    completedDate: {
      type: Date,
    },
    inspectorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Inspector ID is required"],
    },
    items: {
      type: [InspectionItemSchema],
      default: [],
      validate: {
        validator: function (items: IInspectionItem[]) {
          return items.length <= 200;
        },
        message: "Cannot have more than 200 inspection items",
      },
    },
    overallCondition: {
      type: String,
      enum: ["excellent", "good", "fair", "poor"],
      required: function (this: IInspection): boolean {
        return this.status === "completed";
      },
    },
    tenantSignature: {
      type: SignatureSchema,
    },
    inspectorSignature: {
      type: SignatureSchema,
    },
    photos: {
      type: [String],
      default: [],
      validate: {
        validator: function (photos: string[]) {
          return photos.length <= 50;
        },
        message: "Cannot have more than 50 photos",
      },
    },
    notes: {
      type: String,
      trim: true,
      maxlength: [2000, "Notes too long"],
    },
    cancellationReason: {
      type: String,
      trim: true,
      maxlength: [1000, "Cancellation reason too long"],
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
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

// Indexes for better query performance
InspectionSchema.index({ propertyId: 1, type: 1 });
InspectionSchema.index({ tenantId: 1 });
InspectionSchema.index({ leaseId: 1 });
InspectionSchema.index({ inspectorId: 1 });
InspectionSchema.index({ status: 1, scheduledDate: 1 });
InspectionSchema.index({ deletedAt: 1 });

// Virtual for inspection duration
InspectionSchema.virtual("duration").get(function () {
  if (!this.completedDate) return null;
  const startTime = this.createdAt.getTime();
  const endTime = this.completedDate.getTime();
  return Math.floor((endTime - startTime) / (1000 * 60)); // Duration in minutes
});

// Virtual for items requiring attention
InspectionSchema.virtual("itemsRequiringAttention").get(function () {
  return this.items.filter((item: IInspectionItem) => item.requiresAttention);
});

// Virtual for completion percentage
InspectionSchema.virtual("completionPercentage").get(function () {
  if (this.items.length === 0) return 0;
  const completedItems = this.items.filter(
    (item: IInspectionItem) => item.condition,
  );
  return Math.round((completedItems.length / this.items.length) * 100);
});

// Instance method to start inspection
InspectionSchema.methods.start = function () {
  this.status = "in_progress";
  return this.save();
};

// Instance method to complete inspection
InspectionSchema.methods.complete = function (
  overallCondition: string,
  notes?: string,
) {
  this.status = "completed";
  this.completedDate = new Date();
  this.overallCondition = overallCondition;
  if (notes) this.notes = notes;
  return this.save();
};

// Instance method to cancel inspection
InspectionSchema.methods.cancel = function (reason?: string) {
  this.status = "cancelled";
  // Recorded separately: assigning to `notes` here erased the scheduling notes
  // the operator had written when the inspection was created.
  if (reason) this.cancellationReason = reason;
  return this.save();
};

// Instance method to add signature
InspectionSchema.methods.addTenantSignature = function (
  signature: string,
  ipAddress?: string,
) {
  this.tenantSignature = {
    signedAt: new Date(),
    signature,
    ipAddress,
  };
  return this.save();
};

InspectionSchema.methods.addInspectorSignature = function (signature: string) {
  this.inspectorSignature = {
    signedAt: new Date(),
    signature,
  };
  return this.save();
};

// Instance method to add inspection item
InspectionSchema.methods.addItem = function (item: IInspectionItem) {
  this.items.push(item);
  return this.save();
};

// Instance method to update item condition
InspectionSchema.methods.updateItemCondition = function (
  itemIndex: number,
  condition: string,
  notes?: string,
  photos?: string[],
) {
  if (itemIndex >= 0 && itemIndex < this.items.length) {
    this.items[itemIndex].condition = condition;
    if (notes) this.items[itemIndex].notes = notes;
    if (photos) this.items[itemIndex].photos = photos;
    this.items[itemIndex].requiresAttention = ["poor", "damaged"].includes(
      condition,
    );
  }
  return this.save();
};

// Query middleware to exclude soft deleted documents
InspectionSchema.pre(/^find/, function () {
  // @ts-ignore
  this.find({ deletedAt: null });
});

// Pre-save middleware for validation
InspectionSchema.pre("save", async function (next) {
  // Validate property exists
  if (this.isModified("propertyId")) {
    const Property = mongoose.model("Property");
    const property = await Property.findById(this.propertyId);

    if (!property) {
      return next(validationError("Property not found"));
    }
  }

  // Validate tenant exists if provided
  if (this.isModified("tenantId") && this.tenantId) {
    const { tenantIdentityDAL } = await import(
      "@/lib/dal/tenant-identity.dal"
    );
    const tenantUserId = await tenantIdentityDAL.resolveTenantUserId(
      this.tenantId.toString(),
      this.$session?.() ?? undefined
    );
    if (!tenantUserId) {
      return next(validationError("Tenant not found"));
    }
    this.tenantId = tenantUserId;
  }

  // Validate lease exists if provided
  if (this.isModified("leaseId") && this.leaseId) {
    const Lease = mongoose.model("Lease");
    const lease = await Lease.findById(this.leaseId).session(
      this.$session?.() ?? null
    );

    if (!lease) {
      return next(validationError("Lease not found"));
    }
    if (
      this.tenantId &&
      lease.tenantId?.toString() !== this.tenantId.toString()
    ) {
      return next(
        validationError("Inspection tenant does not match lease tenant"),
      );
    }
    if (lease.propertyId?.toString() !== this.propertyId?.toString()) {
      return next(
        validationError("Inspection property does not match lease property"),
      );
    }
  }

  // Validate inspector exists and has appropriate role
  if (this.isModified("inspectorId")) {
    const User = mongoose.model("User");
    const inspector = await User.findById(this.inspectorId);

    if (!inspector) {
      return next(validationError("Inspector not found"));
    }

    // Resolve the role's access level instead of matching literal role names.
    // The hardcoded list this replaced only knew the built-in roles, so every
    // custom staff role the inspector picker offers was rejected here after the
    // operator had already chosen it.
    //
    // Deliberately isCompanyStaff and NOT isCompanyStaffAccessRole(): that
    // helper also accepts any role merely holding a staff-ish permission, and
    // the built-in tenant role carries lease_view — which would make tenants
    // assignable as inspectors. This predicate is exactly the one the picker
    // filters on, so the two can no longer disagree.
    const inspectorProfile = await resolveAccessProfileForValidation(
      inspector.role,
    );
    if (!inspectorProfile.isCompanyStaff) {
      return next(validationError("Invalid inspector role"));
    }
  }

  // Validate scheduled date is not in the past (for new inspections)
  if (
    this.isNew &&
    this.scheduledDate.getTime() < Date.now() - PAST_DATE_TOLERANCE_MS
  ) {
    return next(validationError("Scheduled date cannot be in the past"));
  }

  next();
});

// Create and export the model
const Inspection: Model<IInspection> =
  mongoose.models?.Inspection ||
  mongoose.model<IInspection>("Inspection", InspectionSchema);

export default Inspection;
