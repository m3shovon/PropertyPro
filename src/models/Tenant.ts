import mongoose, { Schema, Model } from "mongoose";
import { ITenant, IEmergencyContact } from "@/types";
import { isTenantAccessRole } from "@/lib/model-access";
import {
  encryptSensitiveValue,
  isEncryptedSensitiveValue,
} from "@/lib/sensitive-data";

// Emergency Contact subdocument schema
const EmergencyContactSchema = new Schema<IEmergencyContact>(
  {
    name: {
      type: String,
      required: false,
      trim: true,
      maxlength: [100, "Name cannot exceed 100 characters"],
    },
    relationship: {
      type: String,
      required: false,
      trim: true,
      maxlength: [50, "Relationship cannot exceed 50 characters"],
    },
    phone: {
      type: String,
      required: false,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        "Please enter a valid email address",
      ],
    },
  },
  { _id: false }
);

// Employment Info subdocument schema
const EmploymentInfoSchema = new Schema(
  {
    employer: {
      type: String,
      required: [true, "Employer name is required"],
      trim: true,
      maxlength: [200, "Employer name cannot exceed 200 characters"],
    },
    // Only the employer is required. The tenant form presents this whole
    // section as optional, so requiring the rest made a partially-known
    // employer (no start date on file) fail the entire tenant save.
    position: {
      type: String,
      trim: true,
      maxlength: [100, "Position cannot exceed 100 characters"],
    },
    income: {
      type: Number,
      min: [0, "Income cannot be negative"],
      max: [10000000, "Income cannot exceed $10,000,000"],
    },
    startDate: {
      type: Date,
    },
  },
  { _id: false }
);

const TenantSchema = new Schema<ITenant>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "User ID is required"],
      unique: true,
    },
    dateOfBirth: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field
          const now = new Date();
          const birthDate = new Date(date);

          // Check if date is valid
          if (isNaN(birthDate.getTime())) return false;

          // Check if date is not in the future
          if (birthDate > now) return false;

          const age =
            (now.getTime() - birthDate.getTime()) /
            (365.25 * 24 * 60 * 60 * 1000);
          return age >= 18 && age <= 120;
        },
        message: "Tenant must be between 18 and 120 years old",
      },
    },
    ssn: {
      type: String,
      trim: true,
      set: encryptSensitiveValue,
      select: false, // Don't include in queries by default for security
      validate: {
        validator: function (ssn: string) {
          if (!ssn) return true; // Optional field
          return (
            isEncryptedSensitiveValue(ssn) || /^\d{3}-\d{2}-\d{4}$/.test(ssn)
          );
        },
        message: "Please enter a valid SSN format (XXX-XX-XXXX)",
      },
    },
    employmentInfo: {
      type: EmploymentInfoSchema,
      default: null,
    },
    emergencyContacts: {
      type: [EmergencyContactSchema],
      default: [],
      validate: {
        validator: function (contacts: IEmergencyContact[]) {
          return contacts.length <= 5;
        },
        message: "Cannot have more than 5 emergency contacts",
      },
    },
    documents: {
      type: [String],
      default: [],
      validate: {
        validator: function (docs: string[]) {
          return docs.length <= 20;
        },
        message: "Cannot have more than 20 documents",
      },
    },
    stripeCustomerId: {
      type: String,
      trim: true,
      index: true,
    },
    creditScore: {
      type: Number,
      min: [300, "Credit score cannot be less than 300"],
      max: [850, "Credit score cannot exceed 850"],
    },
    // Legacy field — User.backgroundCheckStatus is canonical (the approve /
    // reject workflows write there). No default: an implicit "pending" here
    // used to shadow the User's real value in the merged tenant view.
    backgroundCheckStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
    },
    applicationDate: {
      type: Date,
      required: [true, "Application date is required"],
      default: Date.now,
    },
    moveInDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field

          // No range cap. A tenancy that started 10 or 20 years ago is a real
          // record to import, and a future move-in is a real plan to schedule;
          // the only thing this field cannot be is an unparseable date.
          return !isNaN(new Date(date).getTime());
        },
        message: "Move-in date must be a valid date",
      },
    },
    moveOutDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date || !this.moveInDate) return true; // Optional fields
          return date >= this.moveInDate;
        },
        message: "Move-out date cannot be before move-in date",
      },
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
        delete (ret as { ssn?: string }).ssn; // Never expose SSN in JSON
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  }
);

// Indexes for performance (userId index is already created by unique: true)
TenantSchema.index({ applicationDate: -1 });
TenantSchema.index({ backgroundCheckStatus: 1 });
TenantSchema.index({ moveInDate: 1 });
TenantSchema.index({ moveOutDate: 1 });
TenantSchema.index({ deletedAt: 1 });
TenantSchema.index({ createdAt: -1 });

// Virtual for tenant age
TenantSchema.virtual("age").get(function () {
  if (!this.dateOfBirth) return null;
  const age =
    (Date.now() - this.dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return Math.floor(age);
});

// Virtual for application status (based on move dates)
TenantSchema.virtual("applicationStatus").get(function () {
  if (this.moveOutDate) return "moved_out";
  if (this.moveInDate) return "active";
  return "pending";
});

// Virtual for tenancy duration
TenantSchema.virtual("tenancyDuration").get(function () {
  if (!this.moveInDate) return null;
  const endDate = this.moveOutDate || new Date();
  const duration = endDate.getTime() - this.moveInDate.getTime();
  return Math.floor(duration / (24 * 60 * 60 * 1000)); // Days
});

// Static method to find active tenants
TenantSchema.statics.findActive = function () {
  return this.find({
    moveInDate: { $exists: true },
    moveOutDate: null,
    deletedAt: null,
  });
};

// Static method to find by background check status (for actual background check tracking)
TenantSchema.statics.findByBackgroundCheckStatus = function (status: string) {
  const query: any = { deletedAt: null };
  query.backgroundCheckStatus = status;
  return this.find(query);
};

// Static method to find by move status (for move-in/out tracking)
TenantSchema.statics.findByMoveStatus = function (status: string) {
  const query: any = { deletedAt: null };

  switch (status) {
    case "active":
      query.moveInDate = { $exists: true };
      query.moveOutDate = null;
      break;
    case "moved_out":
      query.moveOutDate = { $exists: true };
      break;
  }

  return this.find(query);
};

// Query middleware to exclude soft deleted documents
TenantSchema.pre(/^find/, function () {
  // @ts-ignore
  this.find({ deletedAt: null });
});

// Pre-save middleware for validation
TenantSchema.pre("save", async function (next) {
  // Validate user exists and has tenant role
  if (this.isModified("userId")) {
    const User = mongoose.model("User");
    const user = await User.findById(this.userId);

    if (!user) {
      return next(new Error("User not found"));
    }

    if (!(await isTenantAccessRole(user.role))) {
      return next(new Error("User must have tenant role"));
    }
  }

  next();
});

// Create and export the model
const Tenant: Model<ITenant> =
  mongoose.models?.Tenant || mongoose.model<ITenant>("Tenant", TenantSchema);

export default Tenant;
