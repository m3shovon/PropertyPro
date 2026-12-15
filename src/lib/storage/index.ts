/**
 * PropertyPro - Storage Service
 *
 * The single entry point for reading and writing files, whatever backend an
 * install has configured (Cloudflare R2, AWS S3, DigitalOcean Spaces, MinIO).
 * Every route should go through this module rather than constructing an S3
 * client of its own.
 *
 * Server-side only — pulls in the AWS SDK, sharp and `fs`. Client components
 * that only need provider names or labels should import `@/lib/storage/types`.
 */

import {
  getStorageConfig,
  type ResolvedStorageConfig,
} from "@/lib/services/storage-config.service";
import { S3CompatibleProvider } from "./providers/s3-compatible";
import { CloudinaryProvider } from "./providers/cloudinary";
import { processImage } from "./image";
import {
  deleteLocalFile,
  isLegacyLocalKey,
  listLocalObjects,
  readLocalFile,
} from "./providers/local";
import {
  generateBrandingKey,
  generateStorageKey,
  isExcludedFromMediaLibrary,
  extensionOf,
  STORAGE_FOLDERS,
  STORAGE_ROOT_PREFIX,
} from "./key";
import {
  storageProviderLabel,
  type StorageService,
  type StorageUploadOptions,
  type StorageUploadOutcome,
  type StoredStorageProvider,
} from "./types";

import {
  extractObjectKey as extractObjectKeyFromUrl,
  isManagedStorageUrl,
} from "./url";

export * from "./types";
export * from "./key";
export { isLegacyLocalUrl } from "./url";

/**
 * One provider instance per distinct credential set.
 *
 * Each `S3CompatibleProvider` owns an `S3Client` with its own connection pool,
 * so building one per file turned a 20-file upload into 20 TLS handshakes
 * against the same bucket. Keyed on the credentials themselves, so a settings
 * change simply lands on a different key and the stale client falls out.
 */
const serviceCache = new Map<string, StorageService>();

function serviceCacheKey(config: ResolvedStorageConfig): string {
  const { accountId, endpoint, region, bucketName, accessKeyId, publicUrl } =
    config.credentials;
  return [
    config.provider,
    accountId,
    endpoint,
    region,
    bucketName,
    accessKeyId,
    publicUrl,
  ].join("|");
}

/**
 * Build (or reuse) a client for the active provider. Throws a message an admin
 * can act on when storage is unconfigured — that is the single place the "you
 * haven't set this up" wording lives.
 */
export function createStorageService(
  config: ResolvedStorageConfig
): StorageService {
  if (config.provider === "local") {
    throw new Error(
      "Local storage is no longer supported for new uploads. Choose Cloudflare R2, AWS S3, DigitalOcean Spaces or MinIO in Settings → Storage."
    );
  }
  if (!config.configured) {
    throw new Error(
      `${storageProviderLabel(config.provider)} is not fully configured — missing ${config.missing.join(
        ", "
      )}. Add the credentials in Settings → Storage, or set the STORAGE_* environment variables.`
    );
  }

  const key = serviceCacheKey(config);
  const cached = serviceCache.get(key);
  if (cached) return cached;

  const service =
    config.provider === "cloudinary"
      ? new CloudinaryProvider({
          provider: config.provider,
          ...config.credentials,
        })
      : new S3CompatibleProvider({
          provider: config.provider,
          ...config.credentials,
        });
  // Bounded so a long-lived process cannot accumulate clients across repeated
  // credential edits; in practice only one entry is ever live.
  if (serviceCache.size >= 4) serviceCache.clear();
  serviceCache.set(key, service);
  return service;
}

/** Client for the currently-active provider. */
export async function getStorageService(
  configOverride?: ResolvedStorageConfig
): Promise<StorageService> {
  const config = configOverride ?? (await getStorageConfig());
  return createStorageService(config);
}

// ============================================================================
// Uploads
// ============================================================================

/**
 * Upload a single file. Images are optimised with sharp on the way through;
 * everything else is stored byte-for-byte.
 */
export async function uploadFile(
  file: File,
  options: StorageUploadOptions = {},
  configOverride?: ResolvedStorageConfig
): Promise<StorageUploadOutcome> {
  const config = configOverride ?? (await getStorageConfig());

  let service: StorageService;
  try {
    service = createStorageService(config);
  } catch (error) {
    return {
      success: false,
      reason: "not_configured",
      error: error instanceof Error ? error.message : "Storage unavailable",
    };
  }

  // The admin's "maximum file size" setting is enforced here so it applies to
  // every upload path, not just the media library. Routes may still impose a
  // narrower, feature-specific limit of their own.
  const maxBytes = config.maxFileSizeMB * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      success: false,
      reason: "too_large",
      error: `File exceeds the ${config.maxFileSizeMB}MB upload limit`,
    };
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  return service.uploadBuffer(buffer, {
    ...options,
    contentType: options.contentType || file.type || "application/octet-stream",
    key: options.key || generateStorageKey(file.name, options.folder),
    metadata: { originalName: file.name, ...options.metadata },
  });
}

/** Upload several files at once. */
export async function uploadMultipleFiles(
  files: File[],
  options: StorageUploadOptions = {},
  configOverride?: ResolvedStorageConfig
): Promise<StorageUploadOutcome[]> {
  const config = configOverride ?? (await getStorageConfig());
  return Promise.all(files.map((file) => uploadFile(file, options, config)));
}

/**
 * Upload a branding asset (logo / favicon). Keeps its own key scheme so the
 * asset history in a bucket stays readable, and always re-encodes through
 * sharp so an oversized upload does not reach the browser untouched.
 */
export async function uploadBrandingAsset(
  buffer: Buffer,
  filename: string,
  type: "logo" | "favicon",
  variant?: "light" | "dark"
): Promise<StorageUploadOutcome> {
  const service = await getStorageService();

  // Processed once here rather than probing the format and letting the
  // provider run the pipeline again — the object has to be named after the
  // format sharp actually produces (an SVG re-encodes to PNG, as it always
  // has, and a `.svg` name on PNG bytes renders as a broken image).
  const { buffer: processed, metadata } = await processImage(buffer, {
    quality: 85,
  });
  const extension = metadata.format || extensionOf(filename, "png");

  const outcome = await service.uploadBuffer(processed, {
    key: generateBrandingKey(type, extension, variant),
    contentType: mimeFromExtension(extension),
    preProcessed: true,
    metadata: {
      type,
      variant: variant || "default",
      originalFilename: filename,
    },
  });

  // The provider skipped sharp, so carry the dimensions from the pass above —
  // the settings UI stores them alongside the asset.
  return outcome.success
    ? {
        ...outcome,
        width: metadata.width,
        height: metadata.height,
        format: metadata.format,
      }
    : outcome;
}

/**
 * Variant URLs for a branding asset.
 *
 * No S3-compatible backend does on-the-fly image transformation, so every
 * variant resolves to the one pre-processed object that was uploaded. The map
 * shape is kept because the settings UI stores it.
 */
export function generateBrandingUrls(
  url: string,
  type: "logo" | "favicon"
): Record<string, string> {
  return type === "logo"
    ? { standard: url, retina: url, small: url, medium: url, large: url }
    : { standard: url, ico16: url, ico32: url, png192: url };
}

// ============================================================================
// Recognising our own URLs
// ============================================================================

/**
 * Does this URL point at storage this deployment controls?
 *
 * A security gate: routes call it before persisting a caller-supplied URL or
 * deleting what it names, so it fails closed when storage is unconfigured.
 * The config lookup behind it is cached, so calling this per URL is cheap.
 */
export async function isStoredFileUrl(
  url: string,
  configOverride?: ResolvedStorageConfig
): Promise<boolean> {
  const config = configOverride ?? (await getStorageConfig());
  return isManagedStorageUrl(url, config);
}

/** Recover the object key from a stored URL, or null when it is not ours. */
export async function resolveObjectKey(
  url: string,
  configOverride?: ResolvedStorageConfig
): Promise<string | null> {
  const config = configOverride ?? (await getStorageConfig());
  return extractObjectKeyFromUrl(url, config);
}

// ============================================================================
// Reads and deletes
// ============================================================================

/**
 * Delete a stored object. Keys left over from the legacy local backend are
 * removed from disk; everything else goes to the active provider.
 */
export async function deleteStoredFile(
  objectKey: string,
  configOverride?: ResolvedStorageConfig
): Promise<boolean> {
  if (!objectKey) return false;
  if (isLegacyLocalKey(objectKey)) return deleteLocalFile(objectKey);

  try {
    const service = await getStorageService(configOverride);
    return await service.deleteFile(objectKey);
  } catch (error) {
    console.error("deleteStoredFile failed:", error);
    return false;
  }
}

/**
 * Delete the object a stored URL points at, if it is one of ours.
 *
 * Every "replace this asset, clean up the old one" path wants exactly this:
 * recognise the URL, recover its key, delete it, and shrug at anything that
 * is not ours (an external avatar, a seed image, a URL from a provider the
 * install has since moved off). Returning a result rather than throwing keeps
 * cleanup from failing the operation that triggered it.
 *
 * Resolves the config once, where the callers used to resolve it twice per URL
 * — `isStoredFileUrl` followed by `resolveObjectKey`, each awaiting its own
 * lookup and re-parsing the URL.
 */
export async function deleteStoredFileByUrl(
  url: string,
  configOverride?: ResolvedStorageConfig
): Promise<"deleted" | "not-ours" | "failed"> {
  if (!url) return "not-ours";

  const config = configOverride ?? (await getStorageConfig());
  const objectKey = extractObjectKeyFromUrl(url, config);
  if (!objectKey) return "not-ours";

  return (await deleteStoredFile(objectKey, config)) ? "deleted" : "failed";
}

/** Read a private object for delivery through an authenticated API route. */
export async function downloadStoredFile(
  objectKey: string,
  configOverride?: ResolvedStorageConfig
): Promise<{ body: Uint8Array; contentType?: string }> {
  if (isLegacyLocalKey(objectKey)) {
    return { body: await readLocalFile(objectKey) };
  }
  const service = await getStorageService(configOverride);
  return service.downloadFile(objectKey);
}

// ============================================================================
// Media library
// ============================================================================

export interface StorageUploadResult {
  provider: StoredStorageProvider;
  url: string;
  /** Provider key used to delete the object later. */
  objectKey: string;
  originalName: string;
  filename: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
}

/**
 * Upload a file to the active provider for the Media library.
 *
 * There is deliberately no fallback backend. The previous version silently
 * wrote to the local disk whenever R2 failed, which hid broken credentials
 * behind uploads that appeared to succeed and left files stranded on one
 * server. A misconfigured provider now surfaces as an error the admin can fix.
 */
export async function saveUpload(
  file: File,
  configOverride?: ResolvedStorageConfig,
  opts?: { folder?: string }
): Promise<StorageUploadResult> {
  const config = configOverride ?? (await getStorageConfig());
  const mimeType = file.type || "application/octet-stream";

  const result = await uploadFile(
    file,
    { folder: opts?.folder ?? STORAGE_FOLDERS.media, quality: 85 },
    config
  );

  if (!result.success || !result.url || !result.objectKey) {
    throw new Error(
      result.error ||
        `${storageProviderLabel(config.provider)} upload failed`
    );
  }

  return {
    provider: config.provider,
    url: result.url,
    objectKey: result.objectKey,
    originalName: file.name,
    filename: result.objectKey.split("/").pop() || file.name,
    mimeType,
    size: result.bytes ?? file.size,
    width: result.width,
    height: result.height,
  };
}

export type MediaType = "image" | "video" | "file";

export interface StoredMediaItem {
  provider: StoredStorageProvider;
  objectKey: string;
  /** Durable URL — safe to copy and persist. */
  url: string;
  /**
   * URL to render a preview with. Equals `url` normally; on a private bucket
   * with no public URL it is a short-lived signed link, which is why it is a
   * separate field: copying a signed URL into a property record would leave a
   * reference that 403s minutes later.
   */
  previewUrl: string;
  filename: string;
  mimeType: string;
  type: MediaType;
  size: number;
  lastModified: string | null;
}

const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  m4v: "video/x-m4v",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
  zip: "application/zip",
};

/** Content type for a bare extension, e.g. "png" -> "image/png". */
export function mimeFromExtension(extension: string): string {
  return EXT_MIME[extension.toLowerCase()] || "application/octet-stream";
}

function mimeFromKey(key: string): string {
  return mimeFromExtension(key.split(".").pop() || "");
}

function typeFromMime(mime: string): MediaType {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  return "file";
}

/**
 * List every media object physically present in storage — the active provider
 * plus anything left on disk by the legacy local backend — merged into one
 * list. This is what powers the Media library browser, so files uploaded by
 * any part of the app (property photos, branding, avatars, direct uploads) all
 * appear.
 *
 * Only objects under the app's own `PropertyPro/` prefix are listed, so a
 * bucket shared with other applications never leaks their contents here.
 */
export async function listStoredMedia(): Promise<{
  items: StoredMediaItem[];
  truncated: boolean;
}> {
  const config = await getStorageConfig();
  const items: StoredMediaItem[] = [];
  let truncated = false;

  if (config.provider !== "local" && config.configured) {
    try {
      const service = createStorageService(config);
      const { objects, truncated: t } = await service.listObjects({
        prefix: STORAGE_ROOT_PREFIX,
      });
      truncated = truncated || t;

      for (const o of objects) {
        if (isExcludedFromMediaLibrary(o.key)) continue;
        const mimeType = mimeFromKey(o.key);
        const publicUrl = service.getPublicUrl(o.key);
        items.push({
          provider: config.provider,
          objectKey: o.key,
          url: publicUrl,
          previewUrl: publicUrl,
          filename: o.key.split("/").pop() || o.key,
          mimeType,
          type: typeFromMime(mimeType),
          size: o.size,
          lastModified: o.lastModified ? o.lastModified.toISOString() : null,
        });
      }
    } catch (err) {
      console.error("listStoredMedia: provider listing failed:", err);
    }
  }

  // Legacy local files from a pre-3.1 install. The same privacy filter as the
  // provider branch applies — tenant legal documents must not be browsable
  // wherever they happen to live.
  try {
    for (const o of await listLocalObjects()) {
      if (isExcludedFromMediaLibrary(o.key)) continue;
      const mimeType = mimeFromKey(o.key);
      items.push({
        provider: "local",
        objectKey: o.key,
        url: `/${o.key}`,
        previewUrl: `/${o.key}`,
        filename: o.key.split("/").pop() || o.key,
        mimeType,
        type: typeFromMime(mimeType),
        size: o.size,
        lastModified: o.lastModified ? o.lastModified.toISOString() : null,
      });
    }
  } catch (err) {
    console.error("listStoredMedia: local listing failed:", err);
  }

  return { items, truncated };
}

/**
 * Make a page of media items loadable in the browser.
 *
 * With a public URL / CDN configured the stored URLs already work. Without one
 * — the usual private-bucket MinIO or S3 setup — each item's `previewUrl` gets
 * a short-lived signed URL instead of a link that would 403. `url` is left
 * alone: it is what the admin copies and pastes into a property record, and a
 * signed URL there would expire within minutes. Only ever called with the page
 * actually being rendered, so a large library does not sign thousands of keys.
 */
export async function withViewableUrls(
  items: StoredMediaItem[]
): Promise<StoredMediaItem[]> {
  const config = await getStorageConfig();
  if (config.provider === "local" || !config.configured) return items;
  if (config.credentials.publicUrl) return items;

  const service = createStorageService(config);
  return Promise.all(
    items.map(async (item) => {
      if (item.provider === "local") return item;
      try {
        return {
          ...item,
          previewUrl: await service.getDownloadUrl(item.objectKey),
        };
      } catch {
        return item;
      }
    })
  );
}

/** Delete a stored object from whichever backend it lives on. */
export async function removeUpload(
  provider: StoredStorageProvider,
  objectKey: string
): Promise<boolean> {
  if (!objectKey) return false;
  if (provider === "local") return deleteLocalFile(objectKey);
  return deleteStoredFile(objectKey);
}

/** Verify the active provider's credentials actually work. */
export async function testStorageConnection(config: ResolvedStorageConfig) {
  try {
    const service = createStorageService(config);
    return await service.testConnection();
  } catch (error) {
    return {
      success: false,
      message:
        error instanceof Error ? error.message : "Storage is not configured",
    };
  }
}
