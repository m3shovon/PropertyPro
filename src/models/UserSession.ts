import mongoose, { Schema, Model } from "mongoose";

// Tracked login sessions for JWT-based auth. One document per sign-in;
// removed automatically by the TTL index once the session expires.
export interface IUserSession {
  _id: mongoose.Types.ObjectId;

  userId: mongoose.Types.ObjectId;
  sessionToken: string; // random id embedded in the JWT at sign-in

  // Client information captured at sign-in
  deviceType: "desktop" | "mobile" | "tablet" | "unknown";
  browser: string;
  os: string;
  ipAddress?: string;
  userAgent?: string;

  lastActivity: Date;
  expiresAt: Date;

  isRevoked: boolean;
  revokedAt?: Date;
  revokedBy?: mongoose.Types.ObjectId;
  revokedReason?: string;

  createdAt: Date;
  updatedAt: Date;
}

const UserSessionSchema = new Schema<IUserSession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sessionToken: {
      type: String,
      required: true,
      unique: true,
    },

    deviceType: {
      type: String,
      enum: ["desktop", "mobile", "tablet", "unknown"],
      default: "unknown",
    },
    browser: {
      type: String,
      default: "Unknown",
    },
    os: {
      type: String,
      default: "Unknown",
    },
    ipAddress: {
      type: String,
    },
    userAgent: {
      type: String,
    },

    lastActivity: {
      type: Date,
      default: Date.now,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },

    isRevoked: {
      type: Boolean,
      default: false,
    },
    revokedAt: {
      type: Date,
    },
    revokedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    revokedReason: {
      type: String,
    },
  },
  {
    timestamps: true,
    collection: "user_sessions",
  }
);

// Expired sessions are cleaned up by MongoDB automatically
UserSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
UserSessionSchema.index({ userId: 1, isRevoked: 1, lastActivity: -1 });

const UserSession: Model<IUserSession> =
  (mongoose.models?.UserSession as Model<IUserSession>) ||
  mongoose.model<IUserSession>("UserSession", UserSessionSchema);

export default UserSession;
