import mongoose, { Schema, Model } from "mongoose";
import {
  IApplication,
  IApplicationFee,
  IApplicationDocument,
  IApplicationLeaseTerms,
  IApplicationPricing,
  IApplicationScreening,
  ApplicationSource,
  ApplicationStatus,
  ApplicationFeeStatus,
  IEmergencyContact,
} from "@/types";
import {
  encryptSensitiveValue,
  isEncryptedSensitiveValue,
} from "@/lib/sensitive-data";

// Application Fee Schema
const ApplicationFeeSchema = new Schema<IApplicationFee>({
  amount: {
    type: Number,
    required: [true, "Application fee amount is required"],
    min: [0, "Application fee cannot be negative"],
    max: [1000, "Application fee too high"],
  },
  status: {
    type: String,
    enum: Object.values(ApplicationFeeStatus),
    default: ApplicationFeeStatus.PENDING,
    required: [true, "Application fee status is required"],
  },
  paymentMethod: {
    type: String,
    trim: true,
  },
  transactionId: {
    type: String,
    trim: true,
  },
  paidAt: {
    type: Date,
  },
});

// Application Document Schema
const ApplicationDocumentSchema = new Schema<IApplicationDocument>({
  type: {
    type: String,
    required: [true, "Document type is required"],
    enum: [
      "id_verification",
      "income_verification",
      "employment_letter",
      "bank_statement",
      "reference_letter",
      "previous_lease",
      "other",
    ],
  },
  fileName: {
    type: String,
    required: [true, "File name is required"],
    trim: true,
  },
  fileUrl: {
    type: String,
    required: [true, "File URL is required"],
    trim: true,
  },
  uploadedAt: {
    type: Date,
    default: Date.now,
  },
  verified: {
    type: Boolean,
    default: false,
  },
});

// Emergency Contact Schema (reused from Tenant model)
const EmergencyContactSchema = new Schema<IEmergencyContact>({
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
    match: [/^\S+@\S+\.\S+$/, "Please enter a valid email address"],
  },
});

// Previous Address Schema
const PreviousAddressSchema = new Schema({
  address: {
    type: String,
    required: [true, "Address is required"],
    trim: true,
    maxlength: [500, "Address too long"],
  },
  landlordName: {
    type: String,
    trim: true,
    maxlength: [100, "Landlord name too long"],
  },
  landlordContact: {
    type: String,
    trim: true,
    maxlength: [100, "Landlord contact too long"],
  },
  moveInDate: {
    type: Date,
    required: [true, "Move-in date is required"],
  },
  moveOutDate: {
    type: Date,
    required: [true, "Move-out date is required"],
  },
  reasonForLeaving: {
    type: String,
    trim: true,
    maxlength: [500, "Reason too long"],
  },
});

/**
 * The lease the applicant asked for. Bounds mirror the checkout's own limits
 * (see lib/checkout/checkout-algorithms.ts) so a payload that bypasses the form
 * cannot store a 40-year term or a household of two hundred.
 */
const ApplicationLeaseTermsSchema = new Schema<IApplicationLeaseTerms>(
  {
    moveInDate: {
      type: Date,
      required: [true, "Move-in date is required"],
    },
    termMonths: {
      type: Number,
      required: [true, "Lease term is required"],
      min: [1, "Lease term must be at least a month"],
      max: [60, "Lease term cannot exceed 60 months"],
    },
    endDate: {
      type: Date,
      required: [true, "Lease end date is required"],
    },
    occupants: {
      adults: {
        type: Number,
        required: [true, "Adult occupant count is required"],
        min: [1, "There must be at least one adult"],
        max: [10, "Too many adults"],
      },
      children: {
        type: Number,
        default: 0,
        min: [0, "Children cannot be negative"],
        max: [10, "Too many children"],
      },
      pets: {
        type: Number,
        default: 0,
        min: [0, "Pets cannot be negative"],
        max: [5, "Too many pets"],
      },
    },
    petDetails: {
      type: String,
      trim: true,
      maxlength: [1000, "Pet details too long"],
    },
    vehicles: {
      type: String,
      trim: true,
      maxlength: [1000, "Vehicle details too long"],
    },
  },
  { _id: false }
);

/** What was quoted at submit time. Always written by the server. */
const ApplicationPricingSchema = new Schema<IApplicationPricing>(
  {
    rentAmount: {
      type: Number,
      required: true,
      min: [0, "Rent cannot be negative"],
    },
    securityDeposit: {
      type: Number,
      required: true,
      min: [0, "Security deposit cannot be negative"],
    },
    proratedFirstMonthRent: {
      type: Number,
      required: true,
      min: [0, "First month rent cannot be negative"],
    },
    petDeposit: {
      type: Number,
      default: 0,
      min: [0, "Pet deposit cannot be negative"],
    },
    applicationFee: {
      type: Number,
      default: 0,
      min: [0, "Application fee cannot be negative"],
    },
    dueAtSigning: {
      type: Number,
      required: true,
      min: [0, "Due at signing cannot be negative"],
    },
  },
  { _id: false }
);

const ApplicationScreeningSchema = new Schema<IApplicationScreening>(
  {
    consentedAt: {
      type: Date,
      required: [true, "Screening consent timestamp is required"],
    },
    annualIncome: {
      type: Number,
      min: [0, "Income cannot be negative"],
      max: [10000000, "Income too high"],
    },
    rentToIncomeRatio: {
      type: Number,
      min: [0, "Ratio cannot be negative"],
    },
    meetsIncomeRequirement: {
      type: Boolean,
    },
  },
  { _id: false }
);

// Main Application Schema
const ApplicationSchema = new Schema<IApplication>(
  {
    referenceNumber: {
      type: String,
      unique: true,
      sparse: true,
    },
    propertyId: {
      type: Schema.Types.ObjectId,
      ref: "Property",
      required: [true, "Property ID is required"],
    },
    // The embedded unit id inside Property.units. Not a ref: units are
    // subdocuments, so there is no collection for mongoose to populate from.
    unitId: {
      type: Schema.Types.ObjectId,
    },
    applicantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Applicant ID is required"],
    },
    status: {
      type: String,
      enum: Object.values(ApplicationStatus),
      default: ApplicationStatus.DRAFT,
      required: [true, "Application status is required"],
    },
    source: {
      type: String,
      enum: Object.values(ApplicationSource),
      default: ApplicationSource.DASHBOARD,
    },
    leaseTerms: {
      type: ApplicationLeaseTermsSchema,
    },
    pricing: {
      type: ApplicationPricingSchema,
    },
    screening: {
      type: ApplicationScreeningSchema,
    },
    applicationFee: {
      type: ApplicationFeeSchema,
      required: [true, "Application fee information is required"],
    },
    personalInfo: {
      firstName: {
        type: String,
        required: [true, "First name is required"],
        trim: true,
        maxlength: [50, "First name too long"],
      },
      lastName: {
        type: String,
        required: [true, "Last name is required"],
        trim: true,
        maxlength: [50, "Last name too long"],
      },
      email: {
        type: String,
        required: [true, "Email is required"],
        trim: true,
        lowercase: true,
        match: [/^\S+@\S+\.\S+$/, "Please enter a valid email address"],
      },
      phone: {
        type: String,
        required: [true, "Phone number is required"],
        trim: true,
        match: [
          /^[\+]?[\d\s\-\(\)\.]{10,20}$/,
          "Please enter a valid phone number",
        ],
      },
      dateOfBirth: {
        type: Date,
        required: [true, "Date of birth is required"],
        validate: {
          validator: function (date: Date) {
            const age =
              (Date.now() - date.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
            return age >= 18 && age <= 120;
          },
          message: "Applicant must be between 18 and 120 years old",
        },
      },
      ssn: {
        type: String,
        trim: true,
        set: encryptSensitiveValue,
        validate: {
          validator: (value: string) =>
            !value ||
            isEncryptedSensitiveValue(value) ||
            /^\d{3}-\d{2}-\d{4}$/.test(value),
          message: "SSN must be in format XXX-XX-XXXX",
        },
        select: false, // Never include in queries by default
      },
    },
    employmentInfo: {
      employer: {
        type: String,
        trim: true,
        maxlength: [200, "Employer name too long"],
      },
      position: {
        type: String,
        trim: true,
        maxlength: [100, "Position too long"],
      },
      income: {
        type: Number,
        min: [0, "Income cannot be negative"],
        max: [10000000, "Income too high"],
      },
      startDate: {
        type: Date,
      },
      employerContact: {
        type: String,
        trim: true,
        maxlength: [100, "Employer contact too long"],
      },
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
    previousAddresses: {
      type: [PreviousAddressSchema],
      default: [],
      validate: {
        validator: function (addresses: any[]) {
          return addresses.length <= 10;
        },
        message: "Cannot have more than 10 previous addresses",
      },
    },
    documents: {
      type: [ApplicationDocumentSchema],
      default: [],
      validate: {
        validator: function (docs: IApplicationDocument[]) {
          return docs.length <= 20;
        },
        message: "Cannot have more than 20 documents",
      },
    },
    additionalInfo: {
      pets: {
        type: String,
        trim: true,
        maxlength: [1000, "Pet information too long"],
      },
      vehicles: {
        type: String,
        trim: true,
        maxlength: [1000, "Vehicle information too long"],
      },
      reasonForMoving: {
        type: String,
        trim: true,
        maxlength: [1000, "Reason for moving too long"],
      },
      additionalNotes: {
        type: String,
        trim: true,
        maxlength: [2000, "Additional notes too long"],
      },
    },
    submittedAt: {
      type: Date,
    },
    reviewedAt: {
      type: Date,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reviewNotes: {
      type: String,
      trim: true,
      maxlength: [2000, "Review notes too long"],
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
      transform: function (doc, ret) {
        delete (ret as { __v?: number }).__v;
        delete ret.personalInfo?.ssn; // Never expose SSN in JSON
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  }
);

// Indexes for better query performance
ApplicationSchema.index({ propertyId: 1, status: 1 });
ApplicationSchema.index({ applicantId: 1 });
ApplicationSchema.index({ status: 1, submittedAt: 1 });
ApplicationSchema.index({ deletedAt: 1 });
// Backs the checkout's duplicate guard — "does this person already have a live
// application for this unit?" — which runs on every public submission.
ApplicationSchema.index({ unitId: 1, applicantId: 1, status: 1 });

// Virtual for application age
ApplicationSchema.virtual("applicationAge").get(function () {
  if (!this.submittedAt) return null;
  return Math.floor(
    (Date.now() - this.submittedAt.getTime()) / (1000 * 60 * 60 * 24)
  );
});

// Instance method to submit application
ApplicationSchema.methods.submit = function () {
  this.status = ApplicationStatus.SUBMITTED;
  this.submittedAt = new Date();
  return this.save();
};

// Instance method to approve application
ApplicationSchema.methods.approve = function (
  reviewerId: string,
  notes?: string
) {
  this.status = ApplicationStatus.APPROVED;
  this.reviewedAt = new Date();
  this.reviewedBy = reviewerId;
  if (notes) this.reviewNotes = notes;
  return this.save();
};

// Instance method to reject application
ApplicationSchema.methods.reject = function (
  reviewerId: string,
  notes?: string
) {
  this.status = ApplicationStatus.REJECTED;
  this.reviewedAt = new Date();
  this.reviewedBy = reviewerId;
  if (notes) this.reviewNotes = notes;
  return this.save();
};

// Query middleware to exclude soft deleted documents
ApplicationSchema.pre(/^find/, function () {
  // @ts-ignore
  this.find({ deletedAt: null });
});

// Pre-save middleware for validation
ApplicationSchema.pre("save", async function (next) {
  // A short, quotable handle for the applicant and for staff on the phone.
  // Derived from the _id so it needs no counter and cannot collide.
  if (this.isNew && !this.referenceNumber) {
    this.referenceNumber = `APP-${this._id.toString().slice(-8).toUpperCase()}`;
  }

  // Validate property exists, and that a named unit really belongs to it —
  // otherwise an application could point at a unit in someone else's building.
  if (this.isModified("propertyId") || this.isModified("unitId")) {
    const Property = mongoose.model("Property");
    const property = await Property.findById(this.propertyId);

    if (!property) {
      return next(new Error("Property not found"));
    }

    if (this.unitId) {
      const unitId = this.unitId.toString();
      const unit = (property.units ?? []).find(
        (candidate: { _id?: unknown }) => candidate?._id?.toString() === unitId
      );
      if (!unit) {
        return next(new Error("Unit not found in this property"));
      }
    }
  }

  // Move-in must precede the end of the term the applicant asked for. The
  // checkout derives one from the other, so a violation here means the payload
  // did not come from it.
  if (this.leaseTerms && this.leaseTerms.endDate <= this.leaseTerms.moveInDate) {
    return next(new Error("Lease end date must be after the move-in date"));
  }

  // Validate applicant exists and has appropriate role
  if (this.isModified("applicantId")) {
    const User = mongoose.model("User");
    const user = await User.findById(this.applicantId);

    if (!user) {
      return next(new Error("Applicant not found"));
    }

    if (!["tenant", "owner"].includes(user.role)) {
      return next(new Error("Invalid applicant role"));
    }
  }

  // Validate previous addresses date logic
  if (this.previousAddresses && this.previousAddresses.length > 0) {
    for (const address of this.previousAddresses) {
      if (address.moveOutDate <= address.moveInDate) {
        return next(new Error("Move-out date must be after move-in date"));
      }
    }
  }

  next();
});

// Create and export the model with safer initialization
let Application: Model<IApplication>;

try {
  // Try to get existing model first
  Application = mongoose.model<IApplication>("Application");
} catch (error) {
  // Model doesn't exist, create it
  Application = mongoose.model<IApplication>("Application", ApplicationSchema);
}

export default Application;
