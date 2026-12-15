/**
 * PropertyPro - Storage Configuration Resolver
 *
 * Resolves the active file-storage configuration:
 *   - provider: which S3-compatible backend is active (R2 / S3 / Spaces /
 *     MinIO). `"local"` may still be stored by an install created before 3.1;
 *     it resolves so those files stay reachable, but it can no longer be
 *     selected and accepts no new uploads.
 *   - credentials: DB-first, env-fallback (mirrors the email/payment
 *     resolvers). Each provider keeps its own credential block, so switching
 *     backends and switching back does not lose what was typed before.
 *
 * The resolved config is cached briefly so uploads don't hit the DB every
 * time. Call `clearStorageConfigCache()` after settings change so the next
 * upload picks up the new values immediately.
 */

import connectDB from "@/lib/mongodb";
import {
  describeMissingCredentials,
  isSelectableProvider,
  DEFAULT_STORAGE_PROVIDER,
  STORAGE_CREDENTIAL_BLOCKS,
  type StorageCredentials,
  type StorageProvider,
  type StoredStorageProvider,
} from "@/lib/storage/types";

export type { StorageProvider, StoredStorageProvider };
// Re-exported so server code has one import for storage configuration; both
// are defined in the dependency-free types module the client can also read.
export { DEFAULT_STORAGE_PROVIDER, STORAGE_CREDENTIAL_BLOCKS };

export interface ResolvedStorageConfig {
  provider: StoredStorageProvider;
  maxFileSizeMB: number;
  credentials: StorageCredentials;
  /** True when every credential this provider needs is present. */
  configured: boolean;
  /** Which credentials this config is missing, for error messages. */
  missing: string[];
  /** Where the active credentials came from. */
  source: "database" | "environment";
}

/**
 * Build a resolved config with `missing` and `configured` derived together.
 *
 * The two must always agree — `configured` is exactly `missing.length === 0` —
 * and hand-writing both at each construction site is how they drift. Every
 * config in the app is built here (or by `unconfiguredLocal` below), so a
 * caller cannot claim a config is usable while credentials are absent.
 */
export function resolveStorageConfigFrom(input: {
  provider: StorageProvider;
  maxFileSizeMB: number;
  credentials: StorageCredentials;
  source: "database" | "environment";
  /** Pre-computed by the caller when it already had to know. */
  missing?: string[];
}): ResolvedStorageConfig {
  const missing =
    input.missing ??
    describeMissingCredentials({
      provider: input.provider,
      ...input.credentials,
    });

  return {
    provider: input.provider,
    maxFileSizeMB: input.maxFileSizeMB,
    credentials: input.credentials,
    missing,
    configured: missing.length === 0,
    source: input.source,
  };
}

/** The one config that is never usable: a pre-3.1 install still set to disk. */
function unconfiguredLocal(maxFileSizeMB: number): ResolvedStorageConfig {
  return {
    provider: "local",
    maxFileSizeMB,
    credentials: {},
    missing: ["an S3-compatible storage provider"],
    configured: false,
    source: "database",
  };
}

const CACHE_TTL_MS = 60 * 1000;
let cache: { value: ResolvedStorageConfig; expiresAt: number } | null = null;

/** First non-empty trimmed string, or undefined. */
function firstSet(...values: Array<string | undefined | null>) {
  for (const value of values) {
    const trimmed = typeof value === "string" ? value.trim() : "";
    if (trimmed) return trimmed;
  }
  return undefined;
}

/**
 * Credentials from the environment. `STORAGE_*` are the current names; the
 * `R2_*` names an earlier release documented still work, so upgrading does not
 * require editing `.env`.
 */
export function getEnvStorageCredentials(): StorageCredentials {
  return {
    accountId: firstSet(process.env.STORAGE_ACCOUNT_ID, process.env.R2_ACCOUNT_ID),
    endpoint: firstSet(process.env.STORAGE_ENDPOINT),
    region: firstSet(process.env.STORAGE_REGION),
    bucketName: firstSet(
      process.env.STORAGE_BUCKET,
      process.env.R2_BUCKET_NAME
    ),
    accessKeyId: firstSet(
      process.env.STORAGE_ACCESS_KEY_ID,
      process.env.R2_ACCESS_KEY_ID
    ),
    secretAccessKey: firstSet(
      process.env.STORAGE_SECRET_ACCESS_KEY,
      process.env.R2_SECRET_ACCESS_KEY
    ),
    publicUrl: firstSet(
      process.env.STORAGE_PUBLIC_URL,
      process.env.R2_PUBLIC_URL,
      process.env.NEXT_PUBLIC_R2_PUBLIC_URL
    ),
  };
}

/** The provider named by the environment, when it names a valid one. */
export function getEnvStorageProvider(): StorageProvider | undefined {
  const raw = firstSet(process.env.STORAGE_PROVIDER);
  return isSelectableProvider(raw) ? raw : undefined;
}

/** Env-only config, used as the fallback and reported in the settings UI. */
export function getEnvStorageConfig(): ResolvedStorageConfig {
  return resolveStorageConfigFrom({
    provider: getEnvStorageProvider() ?? DEFAULT_STORAGE_PROVIDER,
    maxFileSizeMB: 10,
    credentials: getEnvStorageCredentials(),
    source: "environment",
  });
}

/** Normalise whatever is stored into a provider we know how to talk to. */
function normalizeProvider(stored: unknown): StoredStorageProvider {
  if (isSelectableProvider(stored)) return stored;
  // Legacy value from a pre-3.1 install — kept so its files stay reachable.
  if (stored === "local") return "local";
  return DEFAULT_STORAGE_PROVIDER;
}

/** Mongoose subdocuments hide their fields on the prototype — flatten first. */
function plain(value: any): Record<string, any> {
  if (!value) return {};
  return value.toObject?.() ?? value;
}

/**
 * One provider's stored credentials, with the pre-3.1 flat `integrations.r2`
 * block folded in for Cloudflare R2.
 *
 * The single place that knows about the legacy location, so retiring it later
 * is one edit — and so the settings screen, the connection test and the
 * upload path can never disagree about where credentials live.
 *
 * Note the merge is per field rather than "block if present": the schema
 * declares `storage.r2` with `default: () => ({})`, so on a hydrated document
 * it always exists as an empty subdocument. A `block || legacy` fallback would
 * therefore never fire, and a pre-3.1 install's saved credentials would read
 * back blank.
 */
export function readStorageCredentials(
  integrations: any,
  provider: StorageProvider
): StorageCredentials {
  const storage = plain(integrations?.storage);
  const block = plain(storage[STORAGE_CREDENTIAL_BLOCKS[provider]]);
  const legacy = provider === "cloudflare_r2" ? plain(integrations?.r2) : {};

  return {
    accountId: firstSet(block.accountId, legacy.accountId),
    endpoint: firstSet(block.endpoint),
    region: firstSet(block.region),
    bucketName: firstSet(block.bucketName, legacy.bucketName),
    accessKeyId: firstSet(block.accessKeyId, legacy.accessKeyId),
    secretAccessKey: firstSet(block.secretAccessKey, legacy.secretAccessKey),
    publicUrl: firstSet(block.publicUrl, legacy.publicUrl),
  };
}

/**
 * Resolve one provider's credentials: its own settings block first (with the
 * pre-3.1 flat `integrations.r2` block as a fallback), then the environment.
 *
 * Environment credentials are only adopted when `STORAGE_PROVIDER` is unset or
 * names this same provider — otherwise an `.env` configured for, say, AWS S3
 * would be bound to a DigitalOcean Space the admin selected, producing a
 * config that reports "connected" and fails on every request.
 */
function resolveCredentialsFor(
  provider: StorageProvider,
  integrations: any
): Pick<ResolvedStorageConfig, "credentials" | "missing" | "source"> {
  const dbCredentials = readStorageCredentials(integrations, provider);
  const dbMissing = describeMissingCredentials({ provider, ...dbCredentials });
  if (dbMissing.length === 0) {
    return { credentials: dbCredentials, missing: [], source: "database" };
  }

  const envProvider = getEnvStorageProvider();
  if (!envProvider || envProvider === provider) {
    const envCredentials = getEnvStorageCredentials();
    const envMissing = describeMissingCredentials({
      provider,
      ...envCredentials,
    });
    if (envMissing.length === 0) {
      return { credentials: envCredentials, missing: [], source: "environment" };
    }
  }

  // Report against the DB block — that is the one the admin is looking at.
  return { credentials: dbCredentials, missing: dbMissing, source: "database" };
}

/**
 * Resolve the active storage configuration (DB-first, env-fallback).
 * Results are cached for a short period; pass `force` to bypass the cache.
 */
export async function getStorageConfig(
  force = false
): Promise<ResolvedStorageConfig> {
  if (!force && cache && cache.expiresAt > Date.now()) {
    return cache.value;
  }

  const envConfig = getEnvStorageConfig();
  let resolved: ResolvedStorageConfig = envConfig;
  let resolvedFromDatabase = false;

  try {
    await connectDB();
    const { default: SystemSettingsNew } = await import(
      "@/models/SystemSettingsNew"
    );
    const settings = await SystemSettingsNew.getSettings();
    const integrations = settings?.integrations;
    const storage = integrations?.storage;

    const provider = normalizeProvider(storage?.provider);
    const maxFileSizeMB =
      typeof storage?.maxFileSizeMB === "number" && storage.maxFileSizeMB > 0
        ? storage.maxFileSizeMB
        : 10;

    if (provider === "local") {
      // "local" was the pre-3.1 schema default, and the old resolver populated
      // object-store credentials regardless of it — every upload route gated
      // on those credentials, not on this flag. So an install left at "local"
      // may well have all its files in a bucket. Adopt that bucket rather than
      // reporting "no storage", which would strand every object already there.
      const adopted = getEnvStorageProvider() ?? DEFAULT_STORAGE_PROVIDER;
      const carriedOver = resolveCredentialsFor(adopted, integrations);

      resolved =
        carriedOver.missing.length === 0
          ? resolveStorageConfigFrom({
              provider: adopted,
              maxFileSizeMB,
              ...carriedOver,
            })
          : // Genuinely nothing to connect to: uploads are refused with a
            // clear message, and the media library still lists what is on
            // disk so those files stay reachable.
            unconfiguredLocal(maxFileSizeMB);
    } else {
      const creds = resolveCredentialsFor(provider, integrations);
      // A freshly-created SystemSettingsNew document defaults to cloudflare_r2
      // with empty credentials. When no DB credentials are saved for that
      // default and .env.local configures another provider (e.g. cloudinary),
      // use the complete env config instead of failing as unconfigured.
      if (
        creds.missing.length > 0 &&
        provider === DEFAULT_STORAGE_PROVIDER &&
        envConfig.configured
      ) {
        resolved = envConfig;
      } else {
        resolved = resolveStorageConfigFrom({
          provider,
          maxFileSizeMB,
          ...creds,
        });
      }
    }
    resolvedFromDatabase = true;
  } catch (error) {
    // DB unreachable or model missing — fall back to env config silently.
    console.error("getStorageConfig: falling back to env config:", error);
  }

  // Only cache a config that actually came from the database. Caching the env
  // fallback after a transient DB blip would send a full minute of uploads to
  // whichever bucket the environment names — on a split env/DB install, the
  // wrong one, with those URLs persisted permanently.
  if (resolvedFromDatabase) {
    cache = { value: resolved, expiresAt: Date.now() + CACHE_TTL_MS };
  }
  return resolved;
}

/** Invalidate the cached storage config (call after settings are updated). */
export function clearStorageConfigCache(): void {
  cache = null;
}
