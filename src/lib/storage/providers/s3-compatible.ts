/**
 * PropertyPro - S3-Compatible Storage Provider
 *
 * Backs all four selectable providers — Cloudflare R2, AWS S3, DigitalOcean
 * Spaces and MinIO. They differ only in how the endpoint and region are
 * resolved in the constructor; every operation below is identical.
 *
 * Server-side only — imports the AWS SDK and sharp. Import from API routes and
 * server utilities only.
 */

import {
  S3Client,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  type ListObjectsV2CommandOutput,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type sharp from "sharp";

import { processImage } from "../image";
import {
  describeMissingCredentials,
  type StorageConfig,
  type StorageConnectionResult,
  type StorageDownload,
  type StorageListResult,
  type StorageListedObject,
  type StorageProvider,
  type StorageService,
  type StorageUploadOptions,
  type StorageUploadOutcome,
} from "../types";
import { generateStorageKey } from "../key";

/** How long a signed GET URL stays valid when no public URL is configured. */
const SIGNED_URL_TTL_SECONDS = 300;

/**
 * Resolve a usable region for the providers that need a real one. "auto" is
 * R2's convention and can linger on a config migrated from it; AWS and MinIO
 * both reject it, so treat "auto"/empty as us-east-1.
 */
function awsRegion(region: string | undefined): string {
  return region && region !== "auto" ? region : "us-east-1";
}

/**
 * DigitalOcean Spaces addresses every datacenter as
 * `<region>.digitaloceanspaces.com`, so the region slug is the only thing an
 * admin has to supply. nyc3 is the schema default.
 */
function spacesRegion(region: string | undefined): string {
  return region && region !== "auto" ? region : "nyc3";
}

/**
 * The endpoint each provider talks to. Only MinIO supplies its own — every
 * other backend derives one from a field the admin already gave us, so there
 * is no hostname to mistype. Real AWS S3 returns undefined and lets the SDK
 * build the endpoint from the region.
 */
export function resolveEndpoint(
  config: Pick<StorageConfig, "provider" | "accountId" | "endpoint" | "region">
): string | undefined {
  switch (config.provider) {
    case "cloudflare_r2":
      if (!config.accountId) {
        throw new Error("Account ID is required for Cloudflare R2");
      }
      return `https://${config.accountId}.r2.cloudflarestorage.com`;
    case "digitalocean":
      return `https://${spacesRegion(config.region)}.digitaloceanspaces.com`;
    case "minio":
      if (!config.endpoint) {
        throw new Error("Endpoint URL is required for MinIO");
      }
      return config.endpoint;
    default:
      return undefined;
  }
}

/**
 * The region the SDK signs with. R2 always requires "auto" — any stored region
 * there is ignored; Spaces wants its datacenter slug; the rest want a real
 * AWS-style region.
 */
export function resolveRegion(
  config: Pick<StorageConfig, "provider" | "region">
): string {
  if (config.provider === "cloudflare_r2") return "auto";
  if (config.provider === "digitalocean") return spacesRegion(config.region);
  return awsRegion(config.region);
}

/**
 * Build the SDK client for a storage config.
 *
 * Shared with the backup exporter, which needs a raw client to stream object
 * bodies straight into the archive. Keeping one builder means the endpoint,
 * region and addressing style cannot drift between what the app writes to and
 * what a backup reads from.
 */
export function createS3Client(config: StorageConfig): S3Client {
  const endpoint = resolveEndpoint(config);

  return new S3Client({
    endpoint,
    region: resolveRegion(config),
    credentials: {
      accessKeyId: config.accessKeyId!,
      secretAccessKey: config.secretAccessKey!,
    },
    // Path-style addressing for R2 and for any custom endpoint
    // (MinIO/Spaces): virtual-hosted requests to `bucket.<endpoint-host>`
    // usually fail there, and getPublicUrl() builds path-style URLs for
    // custom endpoints — keep the two consistent.
    forcePathStyle: config.provider === "cloudflare_r2" || Boolean(endpoint),
  });
}

export class S3CompatibleProvider implements StorageService {
  readonly provider: StorageProvider;
  private client: S3Client;
  private config: StorageConfig;

  constructor(config: StorageConfig) {
    // Copy before deriving the endpoint below: getStorageConfig() hands the
    // same cached object to every caller for a minute, so writing to it here
    // would leave one provider's endpoint on the config another then reads.
    this.config = { ...config };

    if (config.provider === "local") {
      throw new Error(
        "Local storage is not an S3-compatible provider. Choose Cloudflare R2, AWS S3, DigitalOcean Spaces or MinIO in Settings → Storage."
      );
    }
    this.provider = config.provider;

    const missing = describeMissingCredentials(config);
    if (missing.length > 0) {
      throw new Error(
        `Storage is not fully configured — missing ${missing.join(", ")}.`
      );
    }

    this.config.endpoint = resolveEndpoint(config);
    this.client = createS3Client(config);
  }

  getPublicUrl(objectKey: string): string {
    if (this.config.publicUrl) {
      return `${this.config.publicUrl.replace(/\/$/, "")}/${objectKey}`;
    }

    // Custom endpoint (MinIO / Spaces / R2): path-style, matching the client's
    // forcePathStyle above.
    if (this.config.endpoint) {
      return `${this.config.endpoint.replace(/\/$/, "")}/${
        this.config.bucketName
      }/${objectKey}`;
    }

    // Real AWS S3 virtual-hosted URL.
    return `https://${this.config.bucketName}.s3.${awsRegion(
      this.config.region
    )}.amazonaws.com/${objectKey}`;
  }

  async getDownloadUrl(
    objectKey: string,
    expiresInSeconds = SIGNED_URL_TTL_SECONDS
  ): Promise<string> {
    // A configured public URL means the object is reachable as-is.
    if (this.config.publicUrl) return this.getPublicUrl(objectKey);

    // Otherwise the bucket may well be private (the usual MinIO / private-S3
    // setup), so hand out a short-lived signed URL instead of a link that 403s.
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.config.bucketName,
        Key: objectKey,
      }),
      { expiresIn: expiresInSeconds }
    );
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

      const upload = new Upload({
        client: this.client,
        params: {
          Bucket: this.config.bucketName,
          Key: objectKey,
          Body: finalBuffer,
          ContentType: contentType,
          Metadata: {
            uploadedAt: new Date().toISOString(),
            ...options.metadata,
          },
        },
      });

      await upload.done();

      return {
        success: true,
        url: this.getPublicUrl(objectKey),
        objectKey,
        width: metadata?.width,
        height: metadata?.height,
        format: metadata?.format,
        bytes: finalBuffer.length,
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
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.config.bucketName,
          Key: objectKey,
        })
      );
      return true;
    } catch {
      // Silently fail - object may not exist
      return false;
    }
  }

  async downloadFile(objectKey: string): Promise<StorageDownload> {
    const result = await this.client.send(
      new GetObjectCommand({
        Bucket: this.config.bucketName,
        Key: objectKey,
      })
    );
    if (!result.Body) throw new Error("Storage object body missing");

    return {
      body: await result.Body.transformToByteArray(),
      contentType: result.ContentType,
    };
  }

  /**
   * List objects under a prefix (paginated internally via continuation tokens,
   * capped at `maxKeys`). Used by the Media library to browse everything the
   * app has stored, regardless of which feature uploaded it.
   */
  async listObjects(
    options: { prefix?: string; maxKeys?: number } = {}
  ): Promise<StorageListResult> {
    const maxKeys = options.maxKeys ?? 2000;
    const objects: StorageListedObject[] = [];
    let token: string | undefined = undefined;
    let truncated = false;

    do {
      const res: ListObjectsV2CommandOutput = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.config.bucketName,
          Prefix: options.prefix,
          ContinuationToken: token,
          MaxKeys: 1000,
        })
      );

      for (const o of res.Contents ?? []) {
        if (!o.Key || o.Key.endsWith("/")) continue; // skip folder markers
        objects.push({
          key: o.Key,
          size: o.Size ?? 0,
          lastModified: o.LastModified,
        });
        if (objects.length >= maxKeys) {
          truncated = true;
          break;
        }
      }

      if (objects.length >= maxKeys) {
        truncated = truncated || Boolean(res.IsTruncated);
        break;
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);

    return { objects, truncated };
  }

  async testConnection(): Promise<StorageConnectionResult> {
    const bucket = this.config.bucketName;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      return {
        success: true,
        message: `Successfully connected to bucket "${bucket}".`,
      };
    } catch (error: any) {
      const status = error?.$metadata?.httpStatusCode;

      // A 404 means the credentials worked but the bucket name is wrong.
      if (status === 404 || error?.name === "NotFound") {
        return {
          success: false,
          message: `Connected, but bucket "${bucket}" was not found. Check the bucket name.`,
        };
      }
      if (status === 403 || error?.name === "Forbidden") {
        return {
          success: false,
          message:
            "The credentials were rejected (403 Forbidden). Check the Access Key ID and Secret Access Key.",
        };
      }
      return {
        success: false,
        message: `Connection failed: ${error?.message || "Unknown error"}`,
      };
    }
  }
}
