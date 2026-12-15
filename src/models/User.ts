import mongoose, { Schema, Model, HydratedDocument } from "mongoose";
import { IUser, IUserMethods, UserRole, IEmergencyContact } from "@/types";
import {
  encryptSensitiveValue,
  isEncryptedSensitiveValue,
} from "@/lib/sensitive-data";
import { TENANT_STATUS_TRANSITIONS } from "@/lib/tenants/status-guard";

// Type for User document with methods
export type UserDocument = HydratedDocument<IUser, IUserMethods>;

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
    // Only the employer is required — see the matching note on Tenant's copy
    // of this subdocument. Partial employment info is a valid record.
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

const UserSchema = new Schema<
  IUser,
  Model<IUser, Record<string, never>, IUserMethods>,
  IUserMethods
>(
  {
    email: {
      type: String,
      required: [true, "Email is required"],
      // Uniqueness is enforced by the partial index below, not by `unique: true`
      // here — see EMAIL_UNIQUE_INDEX_NAME.
      lowercase: true,
      trim: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        "Please enter a valid email address",
      ],
    },
    // Set only when a soft-deleted account's email had to be released so the
    // address could be reused. Preserves the address the account signed up with.
    originalEmail: {
      type: String,
      default: undefined,
    },
    // Retained, but no longer written: the credential lives on the Better Auth
    // account record and `setUserPassword` clears this field the first time a
    // password changes. It stays declared so the v2.3 hashes the migration
    // copied remain readable, which is what makes the documented rollback
    // possible. The length rule lived here; it is now in `lockout`-style
    // isolation in `src/lib/password-policy.ts`, enforced on every write path.
    password: {
      type: String,
      select: false,
    },
    firstName: {
      type: String,
      required: [true, "First name is required"],
      trim: true,
      maxlength: [50, "First name cannot exceed 50 characters"],
    },
    lastName: {
      type: String,
      required: [true, "Last name is required"],
      trim: true,
      maxlength: [50, "Last name cannot exceed 50 characters"],
    },
    phone: {
      type: String,
      trim: true,
      match: [
        /^[\+]?[\d\s\-\(\)\.]{10,20}$/,
        "Please enter a valid phone number",
      ],
    },
    role: {
      type: String,
      default: UserRole.TENANT,
      required: [true, "User role is required"],
      trim: true,
      lowercase: true,
      // Defense-in-depth: reject malformed role strings at the schema level.
      // Existence against the Role collection / system roles is still enforced
      // by the API layer; this only blocks garbage values on any direct write.
      maxlength: [50, "Role name cannot exceed 50 characters"],
      match: [
        /^[a-z0-9_ -]+$/,
        "Role may contain only lowercase letters, numbers, spaces, underscores or hyphens",
      ],
    },
    avatar: {
      type: String,
      default: null,
    },
    bio: {
      type: String,
      maxlength: [500, "Bio cannot exceed 500 characters"],
      trim: true,
    },
    location: {
      type: String,
      maxlength: [100, "Location cannot exceed 100 characters"],
      trim: true,
    },
    city: {
      type: String,
      maxlength: [50, "City cannot exceed 50 characters"],
      trim: true,
    },
    website: {
      type: String,
      trim: true,
      match: [
        /^(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,6})([\/\w \.-]*)*\/?$/,
        "Please enter a valid website URL",
      ],
    },
    address: {
      type: String,
      maxlength: [200, "Address cannot exceed 200 characters"],
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    emailVerified: {
      type: Date,
      default: null,
    },
    lastLogin: {
      type: Date,
      default: null,
    },
    // Security / authentication tracking
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    failedLoginAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    isLocked: {
      type: Boolean,
      default: false,
    },
    lockedUntil: {
      type: Date,
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    // Tenant-specific fields (only applicable when role is 'tenant')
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
        message: "User must be between 18 and 120 years old",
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
    creditScore: {
      type: Number,
      min: [300, "Credit score cannot be less than 300"],
      max: [850, "Credit score cannot exceed 850"],
    },
    backgroundCheckStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    // Overall tenant status for workflow management
    tenantStatus: {
      type: String,
      enum: [
        "application_submitted",
        "under_review",
        "approved",
        "active",
        "inactive",
        "moved_out",
        "terminated",
      ],
      default: "application_submitted",
      validate: {
        validator: function (status: string) {
          // Only validate for tenant role
          if (this.role !== "tenant") return true;
          return [
            "application_submitted",
            "under_review",
            "approved",
            "active",
            "inactive",
            "moved_out",
            "terminated",
          ].includes(status);
        },
        message: "Invalid tenant status",
      },
    },
    applicationDate: {
      type: Date,
      default: Date.now,
    },
    // Screening and application data
    screeningScore: {
      type: Number,
      min: [0, "Screening score cannot be negative"],
      max: [100, "Screening score cannot exceed 100"],
    },
    applicationNotes: {
      type: String,
      maxlength: [1000, "Application notes cannot exceed 1000 characters"],
      trim: true,
    },
    // Lease relationship
    currentLeaseId: {
      type: Schema.Types.ObjectId,
      ref: "Lease",
      default: null,
    },
    leaseHistory: [
      {
        leaseId: {
          type: Schema.Types.ObjectId,
          ref: "Lease",
        },
        startDate: Date,
        endDate: Date,
        status: {
          type: String,
          enum: ["active", "completed", "terminated", "cancelled"],
        },
      },
    ],
    moveInDate: {
      type: Date,
      validate: {
        validator: function (date: Date) {
          if (!date) return true; // Optional field

          // No range cap. moveInDate mirrors the lease start date, and leases
          // themselves accept any start date, so capping here only rejected
          // legitimate historical tenancies during import and edit.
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
    // Status change audit trail
    statusHistory: [
      {
        status: {
          type: String,
          required: true,
        },
        changedBy: {
          type: Schema.Types.ObjectId,
          ref: "User",
          required: true,
        },
        changedAt: {
          type: Date,
          default: Date.now,
        },
        reason: {
          type: String,
          maxlength: [500, "Reason cannot exceed 500 characters"],
          trim: true,
        },
        notes: {
          type: String,
          maxlength: [1000, "Notes cannot exceed 1000 characters"],
          trim: true,
        },
      },
    ],
    // Additional tenant metadata
    preferredContactMethod: {
      type: String,
      enum: ["email", "phone", "text", "app"],
      default: "email",
    },
    emergencyContactVerified: {
      type: Boolean,
      default: false,
    },
    backgroundCheckCompletedAt: {
      type: Date,
    },
    lastStatusUpdate: {
      type: Date,
      default: Date.now,
    },

    // Notification preferences
    notificationPreferences: {
      calendar: {
        email: {
          enabled: {
            type: Boolean,
            default: true,
          },
          invitations: {
            type: Boolean,
            default: true,
          },
          reminders: {
            type: Boolean,
            default: true,
          },
          updates: {
            type: Boolean,
            default: true,
          },
          cancellations: {
            type: Boolean,
            default: true,
          },
          dailyDigest: {
            type: Boolean,
            default: false,
          },
          weeklyDigest: {
            type: Boolean,
            default: true,
          },
        },
        sms: {
          enabled: {
            type: Boolean,
            default: false,
          },
          reminders: {
            type: Boolean,
            default: false,
          },
          urgentUpdates: {
            type: Boolean,
            default: false,
          },
        },
        push: {
          enabled: {
            type: Boolean,
            default: true,
          },
          reminders: {
            type: Boolean,
            default: true,
          },
          updates: {
            type: Boolean,
            default: true,
          },
          invitations: {
            type: Boolean,
            default: true,
          },
        },
        reminderTiming: {
          default: {
            type: [Number],
            default: [15, 60],
          },
          highPriority: {
            type: [Number],
            default: [15, 60, 1440],
          },
          lowPriority: {
            type: [Number],
            default: [60],
          },
        },
        digestTiming: {
          dailyTime: {
            type: String,
            default: "08:00",
          },
          weeklyDay: {
            type: Number,
            default: 1,
          },
          weeklyTime: {
            type: String,
            default: "09:00",
          },
        },
        quietHours: {
          enabled: {
            type: Boolean,
            default: true,
          },
          startTime: {
            type: String,
            default: "22:00",
          },
          endTime: {
            type: String,
            default: "08:00",
          },
          timezone: {
            type: String,
            default: "local",
          },
        },
      },
    },
  },
  {
    timestamps: true,
    collection: "users", // Explicitly set collection name
    toJSON: {
      virtuals: true,
      transform: function (_doc, ret: any) {
        delete ret.password;
        delete ret.__v;
        delete ret.ssn; // Never expose SSN in JSON
        return ret;
      },
    },
    toObject: {
      virtuals: true,
    },
  }
);

/**
 * Email uniqueness is scoped to live accounts. A plain `unique: true` index kept
 * a soft-deleted user's address reserved forever, so re-creating a tenant that
 * had been deleted failed with E11000 — even though every app-level check
 * passes, because the `pre(/^find/)` hook hides soft-deleted rows.
 *
 * The index is named so it cannot collide with the legacy `email_1` that older
 * databases still carry; `npm run db:migrate-email-index` drops that one.
 */
export const EMAIL_UNIQUE_INDEX_NAME = "email_unique_active";
export const LEGACY_EMAIL_UNIQUE_INDEX_NAME = "email_1";

// Indexes for performance - with error handling to prevent emitWarning issues
try {
  UserSchema.index(
    { email: 1 },
    {
      unique: true,
      partialFilterExpression: { deletedAt: null },
      name: EMAIL_UNIQUE_INDEX_NAME,
    }
  );
  UserSchema.index({ role: 1 });
  UserSchema.index({ isActive: 1 });
  UserSchema.index({ deletedAt: 1 });
  UserSchema.index({ createdAt: -1 });
  // Tenant-specific indexes
  UserSchema.index({ applicationDate: -1 });
  UserSchema.index({ backgroundCheckStatus: 1 });
  UserSchema.index({ moveInDate: 1 });
  UserSchema.index({ moveOutDate: 1 });
} catch (error) {
  // Silently handle index creation errors in development
  if (process.env.NODE_ENV !== "production") {
    console.warn("User index creation warning:", error);
  }
}

// Virtual for full name
UserSchema.virtual("fullName").get(function (this: UserDocument) {
  return `${this.firstName} ${this.lastName}`;
});

// Virtual for initials
UserSchema.virtual("initials").get(function (this: UserDocument) {
  return `${this.firstName.charAt(0)}${this.lastName.charAt(0)}`.toUpperCase();
});

// Virtual for tenant age (only applicable for tenants)
UserSchema.virtual("age").get(function (this: UserDocument) {
  if (!this.dateOfBirth) return null;
  const age =
    (Date.now() - this.dateOfBirth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return Math.floor(age);
});

// Virtual for application status (only applicable for tenants)
UserSchema.virtual("applicationStatus").get(function (this: UserDocument) {
  if (this.role !== "tenant") return null;
  return this.tenantStatus || "application_submitted";
});

// Virtual for display status with user-friendly labels
UserSchema.virtual("displayStatus").get(function (this: UserDocument) {
  if (this.role !== "tenant") return null;

  const statusMap: Record<string, string> = {
    application_submitted: "Application Submitted",
    under_review: "Under Review",
    approved: "Approved",
    active: "Active Tenant",
    inactive: "Inactive",
    moved_out: "Moved Out",
    terminated: "Terminated",
  };

  return statusMap[this.tenantStatus || ""] || "Unknown Status";
});

// Virtual for status color coding
UserSchema.virtual("statusColor").get(function (this: UserDocument) {
  if (this.role !== "tenant") return null;

  const colorMap: Record<string, string> = {
    application_submitted: "secondary",
    under_review: "outline",
    approved: "default",
    active: "default",
    inactive: "secondary",
    moved_out: "secondary",
    terminated: "destructive",
  };

  return colorMap[this.tenantStatus || ""] || "outline";
});

// Virtual for tenancy duration (only applicable for tenants)
UserSchema.virtual("tenancyDuration").get(function (this: UserDocument) {
  if (!this.moveInDate) return null;
  const endDate = this.moveOutDate || new Date();
  const duration = endDate.getTime() - this.moveInDate.getTime();
  return Math.floor(duration / (24 * 60 * 60 * 1000)); // Days
});

// Passwords are no longer stored on the user. Better Auth keeps a credential's
// hash on its account record, and `src/lib/auth-credentials.ts` is the only
// thing that writes it — which is also what guarantees a password change
// revokes existing sessions. Assigning `user.password` therefore no longer does
// anything, so this guard fails loudly rather than silently accepting a
// plaintext value that nothing would ever hash or read.
UserSchema.pre("save", function (this: UserDocument, next) {
  if (!this.isModified("password")) return next();

  next(
    new Error(
      "Passwords are not stored on the user. Use setUserPassword() from " +
        "@/lib/auth-credentials instead."
    )
  );
});

/**
 * Keep the two fields Better Auth reads in step with the ones the app writes.
 *
 * Better Auth is mapped onto this collection and expects a boolean
 * `emailVerifiedFlag` and a single `name`, while the application has always
 * written a `emailVerified` Date and a firstName/lastName pair. Deriving them
 * here rather than at each call site is what stops them drifting: verifying an
 * email or renaming a user happens in half a dozen routes, and every one of
 * them would otherwise have to remember to update a field it does not read.
 */
UserSchema.pre("save", function (this: UserDocument, next) {
  if (this.isModified("emailVerified")) {
    this.set("emailVerifiedFlag", Boolean(this.emailVerified));
  }

  if (this.isModified("firstName") || this.isModified("lastName")) {
    const composed = [this.firstName, this.lastName]
      .filter(Boolean)
      .join(" ")
      .trim();
    if (composed) this.set("name", composed);
  }

  next();
});

// The same derivation for update operators, which do not run document
// middleware. Without this, `findByIdAndUpdate({ emailVerified })` would leave
// Better Auth's view of the account stale.
UserSchema.pre(
  ["findOneAndUpdate", "updateOne", "updateMany"],
  function (this: mongoose.Query<unknown, UserDocument>, next) {
    const update = this.getUpdate() as Record<string, any> | null;
    if (!update) return next();

    const set = update.$set ?? update;
    if (!set || typeof set !== "object") return next();

    if ("emailVerified" in set) {
      set.emailVerifiedFlag = Boolean(set.emailVerified);
    }

    if ("firstName" in set || "lastName" in set) {
      const composed = [set.firstName, set.lastName]
        .filter(Boolean)
        .join(" ")
        .trim();
      // Only when both halves are present; a partial update has nothing
      // reliable to compose from and must not clobber the existing name.
      if (set.firstName && set.lastName && composed) set.name = composed;
    }

    if (update.$set) update.$set = set;
    this.setUpdate(update);
    next();
  }
);

// Pre-save middleware for tenant status management
UserSchema.pre("save", async function (this: UserDocument, next) {
  // Only apply to tenants
  if (this.role !== "tenant") return next();

  try {
    // Store original tenant status for validation if status is being modified
    if (
      !this.isNew &&
      this.isModified("tenantStatus") &&
      !this.$locals.originalTenantStatus
    ) {
      const UserModel = this.constructor as Model<IUser>;
      const original = await UserModel.findById(this._id).select(
        "tenantStatus"
      );
      this.$locals.originalTenantStatus =
        original?.tenantStatus || "application_submitted";
    }
    // Initialize tenant status for new tenants
    if (this.isNew && !this.tenantStatus) {
      this.tenantStatus = "application_submitted";
      this.lastStatusUpdate = new Date();

      // Add initial status to history if not already present
      if (!this.statusHistory || this.statusHistory.length === 0) {
        this.statusHistory = [
          {
            status: "application_submitted",
            changedBy: this._id, // Self-initiated
            changedAt: new Date(),
            reason: "Initial application submission",
            notes: "Tenant application created",
          },
        ];
      }
    }

    // Update lastStatusUpdate if tenantStatus changed
    if (this.isModified("tenantStatus")) {
      this.lastStatusUpdate = new Date();
    }

    // Validate status transitions for existing tenants. This must read the
    // shared matrix, not a local copy: a hardcoded duplicate here silently
    // overrode status-guard.ts and rejected transitions the API had approved.
    if (!this.isNew && this.isModified("tenantStatus")) {
      const validTransitions = TENANT_STATUS_TRANSITIONS;

      const originalStatus: string = this.isNew
        ? "application_submitted"
        : (this.$locals.originalTenantStatus as string) ||
          (this.tenantStatus as string) ||
          "application_submitted";
      const newStatus = this.tenantStatus || "application_submitted";

      if (!validTransitions[originalStatus]?.includes(newStatus)) {
        return next(
          new Error(
            `Invalid status transition from ${originalStatus} to ${newStatus}`
          )
        );
      }
    }

    next();
  } catch (error) {
    next(error as Error);
  }
});

// Instance method to check password

// Tenant-specific instance methods with enhanced status workflow
UserSchema.methods.changeStatus = function (
  this: UserDocument,
  newStatus: string,
  changedBy: string,
  reason?: string,
  notes?: string,
  moveDate?: Date
) {
  if (this.role !== "tenant")
    throw new Error("Only tenants can have status changes");

  const currentStatus = this.tenantStatus || "application_submitted";
  if (!TENANT_STATUS_TRANSITIONS[currentStatus]?.includes(newStatus)) {
    throw new Error(
      `Invalid status transition from ${currentStatus} to ${newStatus}`
    );
  }

  // Add to status history
  if (!this.statusHistory) {
    this.statusHistory = [];
  }
  this.statusHistory.push({
    status: newStatus,
    changedBy: changedBy as any,
    changedAt: new Date(),
    reason: reason || "",
    notes: notes || "",
  });

  this.tenantStatus = newStatus as any;
  this.lastStatusUpdate = new Date();

  // Update related fields based on status
  if (newStatus === "approved") {
    this.backgroundCheckStatus = "approved";
    this.backgroundCheckCompletedAt = new Date();
  } else if (newStatus === "terminated") {
    this.backgroundCheckStatus = "rejected";
  }

  // Handle move dates
  if (newStatus === "active" && moveDate) {
    this.moveInDate = moveDate;
  } else if (newStatus === "moved_out" && moveDate) {
    this.moveOutDate = moveDate;
  }

  return this.save();
};

UserSchema.methods.approveApplication = function (
  this: UserDocument,
  changedBy: string,
  reason?: string,
  notes?: string
) {
  return this.changeStatus(
    "approved",
    changedBy,
    reason || "Application approved",
    notes
  );
};

UserSchema.methods.rejectApplication = function (
  this: UserDocument,
  changedBy: string,
  reason?: string,
  notes?: string
) {
  return this.changeStatus(
    "terminated",
    changedBy,
    reason || "Application rejected",
    notes
  );
};

// Instance method to update last login

// Lockout counting moved to the sign-in hooks in `src/lib/better-auth.ts`, with
// the thresholds in `src/lib/lockout-policy.ts`. These methods operated on a
// loaded document and were only ever called from NextAuth's authorize().

// Static method to find active users
UserSchema.statics.findActive = function () {
  return this.find({ isActive: true, deletedAt: null });
};

// Static method to find by role
UserSchema.statics.findByRole = function (role: UserRole) {
  return this.find({ role, isActive: true, deletedAt: null });
};

// Static methods for tenant status queries
UserSchema.statics.findTenantsByStatus = function (status: string) {
  return this.find({
    role: UserRole.TENANT,
    tenantStatus: status,
    isActive: true,
    deletedAt: null,
  });
};

UserSchema.statics.findActiveTenants = function () {
  return this.find({
    role: UserRole.TENANT,
    tenantStatus: "active",
    isActive: true,
    deletedAt: null,
  });
};

UserSchema.statics.findPendingApplications = function () {
  return this.find({
    role: UserRole.TENANT,
    tenantStatus: { $in: ["application_submitted", "under_review"] },
    isActive: true,
    deletedAt: null,
  });
};

UserSchema.statics.getTenantStatusCounts = async function () {
  const pipeline = [
    {
      $match: {
        role: UserRole.TENANT,
        isActive: true,
        deletedAt: null,
      },
    },
    {
      $group: {
        _id: "$tenantStatus",
        count: { $sum: 1 },
      },
    },
  ];

  const results = await this.aggregate(pipeline);
  const counts: Record<string, number> = {};
  results.forEach((result: any) => {
    counts[result._id] = result.count;
  });

  return counts;
};

// Static method for soft delete
UserSchema.methods.softDelete = function (this: UserDocument) {
  this.deletedAt = new Date();
  this.isActive = false;
  return this.save({ validateBeforeSave: false });
};

// Static method to restore soft deleted user
UserSchema.methods.restore = function (this: UserDocument) {
  this.deletedAt = undefined;
  this.isActive = true;
  return this.save({ validateBeforeSave: false });
};

// Query middleware to exclude soft deleted documents
UserSchema.pre(/^find/, function () {
  // @ts-expect-error - Query middleware typing issue in Mongoose
  this.find({ deletedAt: null });
});

// Prevent duplicate email registration
UserSchema.pre("save", async function (this: UserDocument, next) {
  if (!this.isModified("email")) return next();

  const UserModel = mongoose.model<IUser>("User");
  const existingUser = await UserModel.findOne({
    email: this.email,
    _id: { $ne: this._id },
  });

  if (existingUser) {
    const error = new Error("Email already exists");
    return next(error);
  }

  next();
});

// Create and export the model with safer initialization
let User: Model<IUser>;

try {
  // Try to get existing model first
  User = mongoose.model<IUser>("User");
} catch {
  // Model doesn't exist, create it
  User = mongoose.model<IUser>("User", UserSchema);
}

export default User;
