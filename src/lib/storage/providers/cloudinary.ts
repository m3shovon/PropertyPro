/**
 * PropertyPro - Cloudinary Storage Provider
 *
 * Implements `StorageService` against Cloudinary's Upload and Admin REST APIs
 * using Node's built-in `fetch` and `crypto` (no extra SDK dependency).
 *
 * Credential mapping:
 *   bucketName       -> Cloudinary Cloud Name
 *   accessKeyId      -> Cloudinary API Key
 *   secretAccessKey  -> Cloudinary API Secret
 *   publicUrl        -> Optional custom delivery domain (defaults to https://res.cloudinary.com/<cloudName>)
 */

import { createHash } from "node:crypto";
import type sharp from "sharp";

import { processImage } from "../image";
import { extensionOf, generateStorageKey } from "../key";
import {
  describeMissingCredentials,
  type StorageConfig,
  type StorageConnectionResult,
  type StorageDownload,
  type StorageListedObject,
  type StorageListResult,
  type StorageService,
  type StorageUploadOptions,
  type StorageUploadOutcome,
} from "../types";

type CloudinaryResourceType = "image" | "video" | "raw";

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "svg",
  "bmp",
  "tiff",
  "tif",
  "ico",
]);

const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "webm",
  "mov",
  "avi",
  "mkv",
  "m4v",
]);

function resourceTypeFromContentType(contentType: string): CloudinaryResourceType {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  return "raw";
}

function resourceTypeFromKey(objectKey: string): CloudinaryResourceType {
  const ext = extensionOf(objectKey, "").toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  return "raw";
}

function stripExtension(objectKey: string): string {
  const idx = objectKey.lastIndexOf(".");
  const slashIdx = objectKey.lastIndexOf("/");
  if (idx > slashIdx && idx > 0) {
    return objectKey.slice(0, idx);
  }
  return objectKey;
}

function signParams(
  params: Record<string, string | number | undefined>,
  apiSecret: string
): string {
  const toSign = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");

  return createHash("sha1")
    .update(`${toSign}${apiSecret}`)
    .digest("hex");
}

export class CloudinaryProvider implements StorageService {
  readonly provider = "cloudinary" as const;
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly deliveryBaseUrl: string;

  constructor(config: StorageConfig) {
    const missing = describeMissingCredentials(config);
    if (missing.length > 0) {
      throw new Error(
        `Cloudinary is not configured — missing ${missing.join(", ")}`
      );
    }

    this.cloudName = config.bucketName!;
    this.apiKey = config.accessKeyId!;
    this.apiSecret = config.secretAccessKey!;
    this.deliveryBaseUrl = config.publicUrl
      ? config.publicUrl.replace(/\/$/, "")
      : `https://res.cloudinary.com/${this.cloudName}`;
  }

  private basicAuthHeader(): string {
    const token = Buffer.from(`${this.apiKey}:${this.apiSecret}`).toString(
      "base64"
    );
    return `Basic ${token}`;
  }

  getPublicUrl(objectKey: string): string {
    const cleanKey = objectKey.replace(/^\/+/, "");
    const resourceType = resourceTypeFromKey(cleanKey);
    return `${this.deliveryBaseUrl}/${resourceType}/upload/${cleanKey}`;
  }

  async getDownloadUrl(objectKey: string): Promise<string> {
    return this.getPublicUrl(objectKey);
  }

  async uploadBuffer(
    buffer: Buffer,
    options: StorageUploadOptions = {}
  ): Promise<StorageUploadOutcome> {
    try {
      const contentType = options.contentType || "application/octet-stream";

      let finalBuffer: Buffer = buffer;
      let metadata: sharp.Metadata | undefined;

      if (!options.preProcessed && contentType.startsWith("image/")) {
        const processed = await processImage(buffer, options);
        finalBuffer = processed.buffer;
        metadata = processed.metadata;
      }

      const objectKey =
        options.key || generateStorageKey("file.bin", options.folder);
      const resourceType = resourceTypeFromContentType(contentType);
      const publicId =
        resourceType === "raw" ? objectKey : stripExtension(objectKey);
      const timestamp = Math.floor(Date.now() / 1000);

      const signable: Record<string, string | number> = {
        overwrite: "true",
        public_id: publicId,
        timestamp,
      };
      const signature = signParams(signable, this.apiSecret);

      const form = new FormData();
      form.append(
        "file",
        new Blob([new Uint8Array(finalBuffer)], { type: contentType }),
        objectKey.split("/").pop() || "file"
      );
      form.append("api_key", this.apiKey);
      form.append("timestamp", String(timestamp));
      form.append("public_id", publicId);
      form.append("overwrite", "true");
      form.append("signature", signature);

      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${this.cloudName}/${resourceType}/upload`,
        { method: "POST", body: form }
      );

      const data = (await res.json()) as {
        secure_url?: string;
        public_id?: string;
        format?: string;
        bytes?: number;
        width?: number;
        height?: number;
        error?: { message?: string };
      };

      if (!res.ok || !data.secure_url) {
        return {
          success: false,
          reason: "upload_failed",
          error: data.error?.message || `Cloudinary upload failed (${res.status})`,
        };
      }

      const resolvedKey =
        resourceType === "raw" || !data.format
          ? data.public_id || objectKey
          : `${data.public_id || publicId}.${data.format}`;

      return {
        success: true,
        url: data.secure_url,
        objectKey: resolvedKey,
        width: metadata?.width ?? data.width,
        height: metadata?.height ?? data.height,
        format: metadata?.format ?? data.format,
        bytes: data.bytes ?? finalBuffer.length,
      };
    } catch (error) {
      return {
        success: false,
        reason: "upload_failed",
        error: error instanceof Error ? error.message : "Upload failed",
      };
    }
  }

  async deleteFile(objectKey: string): Promise<boolean> {
    const cleanKey = objectKey.replace(/^\/+/, "");
    const primaryType = resourceTypeFromKey(cleanKey);
    const publicId =
      primaryType === "raw" ? cleanKey : stripExtension(cleanKey);

    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = signParams(
        { public_id: publicId, timestamp },
        this.apiSecret
      );

      const body = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: this.apiKey,
        signature,
      });

      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${this.cloudName}/${primaryType}/destroy`,
        { method: "POST", body }
      );
      if (!res.ok) return false;
      const data = (await res.json()) as { result?: string };
      return data.result === "ok" || data.result === "not found";
    } catch {
      return false;
    }
  }

  async downloadFile(objectKey: string): Promise<StorageDownload> {
    const url = this.getPublicUrl(objectKey);
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`Failed to download from Cloudinary (${res.status})`);
    }
    return {
      body: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") || undefined,
    };
  }

  async listObjects(
    options: { prefix?: string; maxKeys?: number } = {}
  ): Promise<StorageListResult> {
    const maxKeys = options.maxKeys ?? 2000;
    const objects: StorageListedObject[] = [];
    let truncated = false;

    const resourceTypes: CloudinaryResourceType[] = ["image", "raw", "video"];

    for (const resourceType of resourceTypes) {
      if (objects.length >= maxKeys) {
        truncated = true;
        break;
      }

      let nextCursor: string | undefined;
      do {
        const params = new URLSearchParams({
          type: "upload",
          max_results: String(Math.min(500, maxKeys - objects.length)),
        });
        if (options.prefix) params.set("prefix", options.prefix);
        if (nextCursor) params.set("next_cursor", nextCursor);

        const res = await fetch(
          `https://api.cloudinary.com/v1_1/${this.cloudName}/resources/${resourceType}?${params.toString()}`,
          {
            headers: { Authorization: this.basicAuthHeader() },
            cache: "no-store",
          }
        );

        if (!res.ok) break;

        const data = (await res.json()) as {
          resources?: Array<{
            public_id: string;
            format?: string;
            bytes?: number;
            created_at?: string;
          }>;
          next_cursor?: string;
        };

        for (const item of data.resources ?? []) {
          const key =
            resourceType === "raw" || !item.format
              ? item.public_id
              : `${item.public_id}.${item.format}`;
          objects.push({
            key,
            size: item.bytes ?? 0,
            lastModified: item.created_at
              ? new Date(item.created_at)
              : undefined,
          });
          if (objects.length >= maxKeys) {
            truncated = true;
            break;
          }
        }

        if (objects.length >= maxKeys) {
          if (data.next_cursor) truncated = true;
          break;
        }
        nextCursor = data.next_cursor;
      } while (nextCursor);
    }

    return { objects, truncated };
  }

  async testConnection(): Promise<StorageConnectionResult> {
    try {
      const res = await fetch(
        `https://api.cloudinary.com/v1_1/${this.cloudName}/ping`,
        {
          headers: { Authorization: this.basicAuthHeader() },
          cache: "no-store",
        }
      );

      if (res.ok) {
        return {
          success: true,
          message: `Successfully connected to Cloudinary cloud "${this.cloudName}".`,
        };
      }

      if (res.status === 401) {
        return {
          success: false,
          message:
            "Cloudinary rejected the credentials (401 Unauthorized). Check the API Key and API Secret.",
        };
      }

      if (res.status === 404) {
        return {
          success: false,
          message: `Cloudinary cloud "${this.cloudName}" was not found. Check the Cloud Name.`,
        };
      }

      return {
        success: false,
        message: `Connection failed (${res.status}).`,
      };
    } catch (error) {
      return {
        success: false,
        message: `Connection failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      };
    }
  }
}

