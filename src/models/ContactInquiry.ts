import mongoose, { Schema, Model } from "mongoose";
import { IContactInquiry, InquiryStatus, InquiryTopic } from "@/types";

const InquiryReplySchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Reply author is required"],
    },
    message: {
      type: String,
      required: [true, "Reply message is required"],
      trim: true,
      maxlength: [5000, "Reply cannot exceed 5000 characters"],
    },
    // The reply is stored even when SMTP rejects it, so staff can see what was
    // written and resend rather than losing the text with the failed send.
    emailDelivered: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const ContactInquirySchema = new Schema<IContactInquiry>(
  {
    referenceNumber: {
      type: String,
      unique: true,
    },
    firstName: {
      type: String,
      required: [true, "First name is required"],
      trim: true,
      maxlength: [100, "First name cannot exceed 100 characters"],
    },
    lastName: {
      type: String,
      required: [true, "Last name is required"],
      trim: true,
      maxlength: [100, "Last name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      lowercase: true,
      maxlength: [200, "Email cannot exceed 200 characters"],
    },
    phone: {
      type: String,
      trim: true,
      maxlength: [40, "Phone cannot exceed 40 characters"],
    },
    topic: {
      type: String,
      enum: Object.values(InquiryTopic),
      default: InquiryTopic.GENERAL,
      required: [true, "Topic is required"],
    },
    propertyRef: {
      type: String,
      trim: true,
      maxlength: [200, "Property reference cannot exceed 200 characters"],
    },
    propertyLabel: {
      type: String,
      trim: true,
      maxlength: [200, "Property label cannot exceed 200 characters"],
    },
    message: {
      type: String,
      required: [true, "Message is required"],
      trim: true,
      maxlength: [5000, "Message cannot exceed 5000 characters"],
    },
    status: {
      type: String,
      enum: Object.values(InquiryStatus),
      default: InquiryStatus.NEW,
      required: [true, "Status is required"],
    },
    source: {
      type: String,
      default: "contact_form",
      trim: true,
    },
    assignedTo: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    replies: {
      type: [InquiryReplySchema],
      default: [],
    },
    readAt: {
      type: Date,
      default: null,
    },
    meta: {
      ipAddress: { type: String, trim: true },
      userAgent: { type: String, trim: true, maxlength: 500 },
    },
    lastRepliedAt: {
      type: Date,
    },
    closedAt: {
      type: Date,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: "contactinquiries",
    toJSON: {
      transform: (_doc: any, ret: any) => {
        ret.id = ret._id?.toString();
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform: (_doc: any, ret: any) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

ContactInquirySchema.pre("save", function (next) {
  if (this.isNew && !this.referenceNumber) {
    this.referenceNumber = `INQ-${this._id.toString().slice(-8).toUpperCase()}`;
  }

  if (this.isModified("status") && this.status === InquiryStatus.CLOSED) {
    this.closedAt = new Date();
  }

  next();
});

// Exclude soft-deleted documents by default
ContactInquirySchema.pre("find", function () {
  this.where({ deletedAt: null });
});

ContactInquirySchema.pre("findOne", function () {
  this.where({ deletedAt: null });
});

ContactInquirySchema.pre("countDocuments", function () {
  this.where({ deletedAt: null });
});

ContactInquirySchema.virtual("fullName").get(function () {
  return `${this.firstName} ${this.lastName}`.trim();
});

ContactInquirySchema.methods.softDelete = function () {
  this.deletedAt = new Date();
  return this.save();
};

ContactInquirySchema.index({ status: 1, createdAt: -1 });
ContactInquirySchema.index({ email: 1 });
ContactInquirySchema.index({ assignedTo: 1, status: 1 });
ContactInquirySchema.index({ createdAt: -1 });

// Prevent model recompilation in development
delete mongoose.models.ContactInquiry;

const ContactInquiry: Model<IContactInquiry> =
  mongoose.models.ContactInquiry ||
  mongoose.model<IContactInquiry>("ContactInquiry", ContactInquirySchema);

export default ContactInquiry;
