/**
 * PropertyPro - Storage Connection Test
 *
 * POST /api/settings/storage/test
 * Admin-only. Verifies a provider's credentials with a HeadBucket call, using
 * the values posted from the form (unsaved). When the secret field is left
 * blank the currently-saved secret is used, so admins can re-test without
 * re-typing it; the environment fills any remaining gap.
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
  getEnvStorageCredentials,
  DEFAULT_STORAGE_PROVIDER,
  readStorageCredentials,
  resolveStorageConfigFrom,
} from "@/lib/services/storage-config.service";
import { testStorageConnection } from "@/lib/storage";
import {
  describeMissingCredentials,
  isSelectableProvider,
  storageProviderLabel,
  type StorageProvider,
} from "@/lib/storage/types";

export const POST = withPermissionAndDB("system_settings")(
  async (_user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await request.json();
      const provider: StorageProvider = isSelectableProvider(body.provider)
        ? body.provider
        : DEFAULT_STORAGE_PROVIDER;

      const env = getEnvStorageCredentials();
      const pick = (value: unknown, fallback?: string) => {
        const trimmed = typeof value === "string" ? value.trim() : "";
        return trimmed || fallback || "";
      };

      const credentials = {
        accountId: pick(body.accountId, env.accountId),
        endpoint: pick(body.endpoint, env.endpoint),
        region: pick(body.region, env.region),
        bucketName: pick(body.bucketName, env.bucketName),
        accessKeyId: pick(body.accessKeyId, env.accessKeyId),
        publicUrl: pick(body.publicUrl, env.publicUrl),
        secretAccessKey:
          typeof body.secretAccessKey === "string" &&
          body.secretAccessKey !== ""
            ? body.secretAccessKey
            : "",
      };

      // Fall back to the saved secret, then env, when the form field is blank.
      // Read through the shared helper so a pre-3.1 install's saved secret is
      // found where the upload path already finds it.
      if (!credentials.secretAccessKey) {
        const settings = await SystemSettingsNew.getSettings();
        const saved = readStorageCredentials(settings?.integrations, provider);
        credentials.secretAccessKey =
          saved.secretAccessKey || env.secretAccessKey || "";
      }

      const missing = describeMissingCredentials({ provider, ...credentials });
      if (missing.length > 0) {
        return createErrorResponse(
          `Missing ${storageProviderLabel(
            provider
          )} credentials: ${missing.join(", ")}`,
          400
        );
      }

      const result = await testStorageConnection(
        resolveStorageConfigFrom({
          provider,
          credentials,
          maxFileSizeMB: 10,
          source: "database",
          missing,
        })
      );

      if (!result.success) {
        return createErrorResponse(result.message, 400);
      }

      return createSuccessResponse({ message: result.message });
    } catch (error) {
      console.error("POST /api/settings/storage/test error:", error);
      return handleApiError(error);
    }
  }
);
