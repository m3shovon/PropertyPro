/**
 * PropertyPro - Storage Types
 *
 * Shared types for the file-storage layer. This module is deliberately pure
 * (types + a label map + tiny helpers, no AWS SDK, no `fs`), so client
 * components can import it without pulling a server-only dependency into the
 * browser bundle.
 */

/**
 * Backends an admin can choose. All four are S3-compatible and share
 * `S3CompatibleProvider` — they differ only in how the endpoint is derived and
 * which fields the admin has to supply:
 *
 *   cloudflare_r2  endpoint from accountId, region always "auto"  (default)
 *   s3             no endpoint (real AWS), region required
 *   digitalocean   endpoint from region (<region>.digitaloceanspaces.com)
 *   minio          endpoint typed in full (self-hosted, any host)
 *   cloudinary     Cloudinary Upload/Admin REST API (bucketName = cloud name)
 */
export type StorageProvider =
  | "cloudflare_r2"
  | "s3"
  | "digitalocean"
  | "minio"
  | "cloudinary";

/**
 * What a settings document may hold. `"local"` is a legacy value, not an
 * option: installs created before 3.1 may still carry it, and their media sits
 * on the server's disk. It is no longer offered in the admin, but it keeps
 * resolving so those files stay reachable until the install picks a real
 * provider.
 */
export type StoredStorageProvider = StorageProvider | "local";

/**
 * Credentials for one backend. Which fields are required depends on the
 * provider — see `PROVIDER_META`.
 */
export interface StorageCredentials {
  /** Cloudflare R2 account ID; the endpoint is derived from it. */
  accountId?: string;
  /** Full endpoint URL. MinIO only — every other provider derives its own. */
  endpoint?: string;
  /** AWS region, or the DigitalOcean datacenter slug (nyc3, fra1, …). */
  region?: string;
  bucketName?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** CDN / custom domain files are served from. */
  publicUrl?: string;
}

export type CredentialField = keyof StorageCredentials;

/** How each credential is named in messages and form labels. */
export const CREDENTIAL_FIELD_LABELS: Record<CredentialField, string> = {
  accountId: "Account ID",
  endpoint: "Endpoint URL",
  region: "Region",
  bucketName: "Bucket Name",
  accessKeyId: "Access Key ID",
  secretAccessKey: "Secret Access Key",
  publicUrl: "Public URL",
};

/** Credentials no S3-compatible backend can work without. */
const UNIVERSAL_REQUIRED: CredentialField[] = [
  "accessKeyId",
  "secretAccessKey",
  "bucketName",
];

/**
 * Everything that distinguishes one provider from another, in one place.
 *
 * The union above, the ordered list, the labels, the required-credential
 * rules, and the settings sub-document key are all derived from this — so
 * adding a fifth S3-compatible backend is one entry here plus its endpoint
 * rule, rather than a dozen scattered edits that are easy to half-finish.
 *
 * Declaration order is the order the settings UI lists them in.
 */
export const PROVIDER_META: Record<
  StorageProvider,
  {
    label: string;
    /** Key of this provider's credential block under `integrations.storage`. */
    settingsKey: string;
    /** Required on top of `UNIVERSAL_REQUIRED`. */
    requires: CredentialField[];
  }
> = {
  cloudflare_r2: {
    label: "Cloudflare R2",
    settingsKey: "r2",
    // publicUrl is required here and nowhere else: R2's derived endpoint is
    // the SigV4-only S3 API, so without a public bucket URL every stored URL
    // is permanently unreachable in a browser.
    requires: ["accountId", "publicUrl"],
  },
  s3: { label: "AWS S3", settingsKey: "s3", requires: ["region"] },
  digitalocean: {
    label: "DigitalOcean Spaces",
    settingsKey: "digitalocean",
    requires: ["region"],
  },
  minio: { label: "MinIO", settingsKey: "minio", requires: ["endpoint"] },
  cloudinary: { label: "Cloudinary", settingsKey: "cloudinary", requires: [] },
};

/** Selectable providers, in the order the settings UI lists them. */
export const STORAGE_PROVIDERS = Object.keys(
  PROVIDER_META
) as StorageProvider[];

/** Settings sub-document key holding each provider's saved credentials. */
export const STORAGE_CREDENTIAL_BLOCKS = Object.fromEntries(
  STORAGE_PROVIDERS.map((id) => [id, PROVIDER_META[id].settingsKey])
) as Record<StorageProvider, string>;

/**
 * Display names, in one place so a server error message and the admin UI never
 * disagree about what a provider is called.
 */
export const STORAGE_PROVIDER_LABELS: Record<StoredStorageProvider, string> = {
  ...(Object.fromEntries(
    STORAGE_PROVIDERS.map((id) => [id, PROVIDER_META[id].label])
  ) as Record<StorageProvider, string>),
  local: "Local Storage (legacy)",
};

/** The provider a fresh install gets, and the fallback for unknown values. */
export const DEFAULT_STORAGE_PROVIDER: StorageProvider = "cloudflare_r2";

/** Human label for any stored provider value, including unknown ones. */
export function storageProviderLabel(provider: string): string {
  return (
    STORAGE_PROVIDER_LABELS[provider as StoredStorageProvider] || provider
  );
}

/** True when `value` is one of the four selectable providers. */
export function isSelectableProvider(value: unknown): value is StorageProvider {
  return STORAGE_PROVIDERS.includes(value as StorageProvider);
}

export interface StorageConfig extends StorageCredentials {
  provider: StoredStorageProvider;
}

/** The credentials this provider needs, universal ones first. */
export function requiredCredentials(
  provider: StoredStorageProvider
): CredentialField[] {
  if (provider === "local") return [];
  return [...UNIVERSAL_REQUIRED, ...PROVIDER_META[provider].requires];
}

/**
 * Which credential fields a provider cannot work without, named the way the
 * admin sees them. Driven entirely by `PROVIDER_META`, so the settings form,
 * the connection test and the upload path cannot disagree about what is
 * required.
 */
export function describeMissingCredentials(
  config: StorageCredentials & { provider: StoredStorageProvider }
): string[] {
  return requiredCredentials(config.provider)
    .filter((field) => !config[field])
    .map((field) => CREDENTIAL_FIELD_LABELS[field]);
}

export interface StorageUploadOptions {
  /** Object folder, e.g. "PropertyPro/media". */
  folder?: string;
  /** Explicit object key; overrides `folder` + generated filename. */
  key?: string;
  contentType?: string;
  metadata?: Record<string, string>;
  /**
   * Skip sharp entirely — the caller has already processed these bytes.
   * Avoids re-running the pipeline on a buffer that came out of it.
   */
  preProcessed?: boolean;
  /** Image processing (ignored for non-images). */
  quality?: number | string;
  width?: number;
  height?: number;
  crop?: string;
}

/**
 * Why an upload failed, so routes can answer with the right status: a file
 * over the limit is the caller's problem (400), a misconfigured or unreachable
 * backend is ours (500).
 */
export type StorageUploadFailure =
  | "too_large"
  | "not_configured"
  | "upload_failed";

export interface StorageUploadOutcome {
  success: boolean;
  url?: string;
  objectKey?: string;
  error?: string;
  reason?: StorageUploadFailure;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
}

export interface StorageListedObject {
  key: string;
  size: number;
  lastModified?: Date;
}

export interface StorageListResult {
  objects: StorageListedObject[];
  truncated: boolean;
}

export interface StorageDownload {
  body: Uint8Array;
  contentType?: string;
}

export interface StorageConnectionResult {
  success: boolean;
  message: string;
}

/**
 * The operations every backend implements. Only `S3CompatibleProvider` fully
 * satisfies this today; legacy local storage is read-only and lives behind a
 * narrower module (`providers/local.ts`).
 */
export interface StorageService {
  readonly provider: StorageProvider;
  uploadBuffer(
    buffer: Buffer,
    options: StorageUploadOptions
  ): Promise<StorageUploadOutcome>;
  deleteFile(objectKey: string): Promise<boolean>;
  downloadFile(objectKey: string): Promise<StorageDownload>;
  listObjects(options?: {
    prefix?: string;
    maxKeys?: number;
  }): Promise<StorageListResult>;
  getPublicUrl(objectKey: string): string;
  /** A URL the browser can load now — public URL, or a signed GET when none. */
  getDownloadUrl(objectKey: string, expiresInSeconds?: number): Promise<string>;
  testConnection(): Promise<StorageConnectionResult>;
}
