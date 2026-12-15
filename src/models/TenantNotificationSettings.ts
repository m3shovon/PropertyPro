import mongoose, { Document, Model, Schema } from "mongoose";

export interface ITenantNotificationSettings extends Document {
  tenantId: mongoose.Types.ObjectId;
  emailNotifications: {
    paymentReminders: boolean;
    paymentConfirmations: boolean;
    overdueNotices: boolean;
    receiptDelivery: boolean;
  };
  reminderSchedule: {
    daysBeforeDue: number[];
    overdueReminders: boolean;
    overdueFrequency: "daily" | "weekly";
  };
  preferences: {
    emailAddress: string;
    phoneNumber?: string;
    smsNotifications: boolean;
    timezone: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const tenantNotificationSettingsSchema = new Schema<ITenantNotificationSettings>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    emailNotifications: {
      paymentReminders: { type: Boolean, default: true },
      paymentConfirmations: { type: Boolean, default: true },
      overdueNotices: { type: Boolean, default: true },
      receiptDelivery: { type: Boolean, default: true },
    },
    reminderSchedule: {
      daysBeforeDue: {
        type: [Number],
        default: [7, 3, 1],
        validate: {
          validator: (days: number[]) =>
            days.every(
              (day) => Number.isInteger(day) && day >= 0 && day <= 90,
            ),
          message: "Reminder days must be integers between 0 and 90",
        },
      },
      overdueReminders: { type: Boolean, default: true },
      overdueFrequency: {
        type: String,
        enum: ["daily", "weekly"],
        default: "weekly",
      },
    },
    preferences: {
      emailAddress: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        match: [/^\S+@\S+\.\S+$/, "Invalid notification email address"],
      },
      phoneNumber: { type: String, trim: true },
      smsNotifications: { type: Boolean, default: false },
      timezone: { type: String, default: "America/New_York" },
    },
  },
  {
    timestamps: true,
    collection: "tenant_notification_settings",
  },
);

const TenantNotificationSettings: Model<ITenantNotificationSettings> =
  (mongoose.models
    .TenantNotificationSettings as Model<ITenantNotificationSettings>) ||
  mongoose.model<ITenantNotificationSettings>(
    "TenantNotificationSettings",
    tenantNotificationSettingsSchema,
  );

export default TenantNotificationSettings;
