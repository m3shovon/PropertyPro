/**
 * PropertyPro - Media model
 *
 * One row per file uploaded through the Media library. Files themselves live in
 * the active storage backend (Cloudflare R2, AWS S3, DigitalOcean Spaces or
 * MinIO); this collection is the index that powers the searchable, paginated
 * library UI regardless of which provider a given file came from.
 */

import mongoose, { Schema, Model } from "mongoose";
import {
  STORAGE_PROVIDERS,
  type StoredStorageProvider,
} from "@/lib/storage/types";

/**
 * Which backend a row's file lives on. `"local"` is legacy — rows written by a
 * pre-3.1 install, never new ones. Derived from the storage layer so adding a
 * provider does not need a matching edit here.
 */
export type MediaProvider = StoredStorageProvider;

export interface IMedia {
  _id: string;
  /** Stored (generated) file name. */
  filename: string;
  /** Original file name as uploaded by the user. */
  originalName: string;
  /** Public URL (absolute; root-relative "/uploads/..." for legacy local). */
  url: string;
  /** Storage backend this file lives on. */
  provider: MediaProvider;
  /** Provider key used to delete the underlying object. */
  objectKey: string;
  mimeType: string;
  /** File size in bytes. */
  size: number;
  width?: number;
  height?: number;
  uploadedBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const MediaSchema = new Schema<IMedia>(
  {
    filename: { type: String, required: true, trim: true },
    originalName: { type: String, required: true, trim: true },
    url: { type: String, required: true },
    provider: {
      type: String,
      enum: [...STORAGE_PROVIDERS, "local"],
      required: true,
    },
    objectKey: { type: String, required: true },
    mimeType: { type: String, default: "application/octet-stream" },
    size: { type: Number, default: 0 },
    width: { type: Number },
    height: { type: Number },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    collection: "media",
  }
);

// Newest-first listing is the default view.
MediaSchema.index({ createdAt: -1 });
// Filter a user's own uploads / who uploaded what.
MediaSchema.index({ uploadedBy: 1, createdAt: -1 });

const Media: Model<IMedia> =
  (mongoose.models?.Media as Model<IMedia>) ||
  mongoose.model<IMedia>("Media", MediaSchema);

export default Media;
