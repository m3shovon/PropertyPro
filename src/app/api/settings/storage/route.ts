/**
 * PropertyPro - Storage Settings API
 *
 * Admin-only endpoints to read and update the file-storage configuration:
 *   - integrations.storage.provider        -> active backend (R2 / S3 /
 *                                             DigitalOcean Spaces / MinIO)
 *   - integrations.storage.maxFileSizeMB
 *   - integrations.storage.<provider>.*    -> that backend's credentials
 *
 * Each provider keeps its own credential block, so switching to another
 * backend and switching back does not lose what was typed before. Credentials
 * are DB-first with an environment fallback, mirroring the email/payment
 * "database vs environment" pattern.
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import SystemSettingsNew from "@/models/SystemSettingsNew";
import {
  getStorageConfig,
  getEnvStorageConfig,
  clearStorageConfigCache,
  STORAGE_CREDENTIAL_BLOCKS,
  DEFAULT_STORAGE_PROVIDER,
  readStorageCredentials,
} from "@/lib/services/storage-config.service";
import {
  describeMissingCredentials,
  isSelectableProvider,
  storageProviderLabel,
  STORAGE_PROVIDERS,
  CREDENTIAL_FIELD_LABELS,
  type CredentialField,
  type StorageProvider,
} from "@/lib/storage/types";
import { auditSystemSettingsChange } from "@/lib/services/settings-change-audit.service";
import {
  isHostAllowedForImageOptimization,
  storagePublicHost,
} from "@/lib/remote-image-domains";
import type { ResolvedStorageConfig } from "@/lib/services/storage-config.service";

/**
 * `next/image` can only optimise hosts named at build time, but storage is
 * configured at runtime — so a custom CDN or self-hosted MinIO host set only
 * in the database makes `/_next/image` answer 400 and every image break.
 * Surfaced here so the admin sees the cause and the fix, not just blank tiles.
 */
function imageOptimizationWarning(resolved: ResolvedStorageConfig) {
  if (!resolved.configured) return null;
  const host = storagePublicHost(resolved.credentials);
  if (!host || isHostAllowedForImageOptimization(host)) return null;

  return {
    host,
    message: `Images served from "${host}" cannot be optimised by Next.js, so they will fail to render. Set STORAGE_PUBLIC_URL (or STORAGE_ENDPOINT) to this host in your environment and rebuild the app.`,
  };
}

/**
 * Credential fields an admin can set, derived from `StorageCredentials` so a
 * new field cannot be added to the model and silently dropped here. The secret
 * is handled separately — it is never sent back to the client.
 */
const CREDENTIAL_FIELDS = (
  Object.keys(CREDENTIAL_FIELD_LABELS) as CredentialField[]
).filter((field) => field !== "secretAccessKey");

/**
 * Shape returned to the client: every provider's block, so the settings form
 * can switch between them without a round trip. `hasSecret` stands in for the
 * secret access key, which never leaves the server.
 */
function serializeStorageSettings(integrations: any) {
  const storage = integrations?.storage || {};

  const providers: Record<string, any> = {};
  for (const provider of STORAGE_PROVIDERS) {
    // Shared with the resolver and the connection test, so a pre-3.1 install's
    // credentials show up here exactly where uploads are already reading them.
    const block = readStorageCredentials(integrations, provider);

    providers[provider] = {
      ...Object.fromEntries(
        CREDENTIAL_FIELDS.map((field) => [field, block[field] || ""])
      ),
      hasSecret: !!block.secretAccessKey,
    };
  }

  return {
    provider: isSelectableProvider(storage.provider)
      ? storage.provider
      : storage.provider === "local"
      ? "local"
      : DEFAULT_STORAGE_PROVIDER,
    maxFileSizeMB:
      typeof storage.maxFileSizeMB === "number" ? storage.maxFileSizeMB : 10,
    providers,
  };
}

// ============================================================================
// GET /api/settings/storage - read storage settings + active source
// ============================================================================
export const GET = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser) => {
    try {
      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      const resolved = await getStorageConfig(true);
      const env = getEnvStorageConfig();

      return createSuccessResponse({
        settings: serializeStorageSettings(settings.integrations),
        active: {
          provider: resolved.provider,
          source: resolved.source,
          configured: resolved.configured,
          missing: resolved.missing,
          imageWarning: imageOptimizationWarning(resolved),
        },
        env: {
          configured: env.configured,
          provider: env.provider,
        },
      });
    } catch (error) {
      console.error("GET /api/settings/storage error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// PUT /api/settings/storage - update storage settings
// ============================================================================
export const PUT = withPermissionAndDB("system_settings")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();

      const provider: StorageProvider = isSelectableProvider(body.provider)
        ? body.provider
        : DEFAULT_STORAGE_PROVIDER;

      const maxFileSizeMB = Math.min(
        Math.max(Number(body.maxFileSizeMB) || 10, 1),
        1024
      );

      let settings = await SystemSettingsNew.getSettings();
      if (!settings) {
        settings = await SystemSettingsNew.createDefaultSettings();
      }

      // Secret-masked snapshot for the audit trail (never raw credentials)
      const auditBefore = serializeStorageSettings(settings.integrations);

      if (!settings.integrations) settings.integrations = {} as any;
      if (!settings.integrations.storage) {
        settings.integrations.storage = {} as any;
      }
      const storage: any = settings.integrations.storage;

      // Merge every provider block the client sent, so credentials for a
      // backend that is not currently selected are still saved.
      const submitted = body.providers || {};
      for (const name of STORAGE_PROVIDERS) {
        const incoming = submitted[name];
        if (!incoming) continue;

        const blockKey = STORAGE_CREDENTIAL_BLOCKS[name];
        // Seeded from the shared reader so the first save of a pre-3.1 install
        // carries its `integrations.r2` credentials forward instead of
        // blanking them.
        const next: any = { ...readStorageCredentials(settings.integrations, name) };

        for (const field of CREDENTIAL_FIELDS) {
          if (typeof incoming[field] === "string") {
            next[field] = incoming[field].trim();
          }
        }

        // A blank secret means "keep the saved one" — the form never receives
        // the current value, so an untouched field must not wipe it.
        if (
          typeof incoming.secretAccessKey === "string" &&
          incoming.secretAccessKey !== ""
        ) {
          next.secretAccessKey = incoming.secretAccessKey;
        }

        if (next.publicUrl && !/^https?:\/\//i.test(next.publicUrl)) {
          return createErrorResponse(
            `${storageProviderLabel(
              name
            )}: Public URL must start with http:// or https://`,
            400
          );
        }
        if (next.endpoint && !/^https?:\/\//i.test(next.endpoint)) {
          return createErrorResponse(
            `${storageProviderLabel(
              name
            )}: Endpoint URL must start with http:// or https://`,
            400
          );
        }

        storage[blockKey] = next;
      }

      // The provider being switched on has to be usable, via its own block or
      // the environment fallback — otherwise saving would break every upload.
      //
      // `.toObject()` is essential: assigning to `storage[blockKey]` above
      // casts the plain object into a Mongoose subdocument, whose fields live
      // on the prototype. Spreading one yields only `$__`/`_doc` internals, so
      // the guard would report every credential missing and reject every save.
      const chosenDoc = storage[STORAGE_CREDENTIAL_BLOCKS[provider]];
      const chosen = chosenDoc?.toObject?.() ?? chosenDoc ?? {};
      const missing = describeMissingCredentials({ provider, ...chosen });
      if (missing.length > 0) {
        const env = getEnvStorageConfig();
        const envMissing = describeMissingCredentials({
          provider,
          ...env.credentials,
        });
        if (envMissing.length > 0) {
          return createErrorResponse(
            `Cannot select ${storageProviderLabel(
              provider
            )}: missing ${missing.join(
              ", "
            )}. Fill in the credentials below, or set the STORAGE_* environment variables.`,
            400
          );
        }
      }

      storage.provider = provider;
      storage.maxFileSizeMB = maxFileSizeMB;

      settings.markModified("integrations");
      settings.updatedBy = user.id as any;
      await settings.save();

      // Make the new config take effect immediately for the next upload.
      clearStorageConfigCache();

      await auditSystemSettingsChange({
        section: "storage",
        user: { id: user.id, email: user.email },
        request,
        before: auditBefore,
        after: serializeStorageSettings(settings.integrations),
      });

      const resolved = await getStorageConfig(true);

      return createSuccessResponse({
        settings: serializeStorageSettings(settings.integrations),
        active: {
          provider: resolved.provider,
          source: resolved.source,
          configured: resolved.configured,
          missing: resolved.missing,
          imageWarning: imageOptimizationWarning(resolved),
        },
        message: "Storage settings saved successfully",
      });
    } catch (error) {
      console.error("PUT /api/settings/storage error:", error);
      return handleApiError(error);
    }
  }
);
