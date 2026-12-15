/**
 * PropertyPro - Branding Upload API
 * Handle file uploads for branding assets (logos, favicons, etc.) to R2
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withRoleAndDB,
} from "@/lib/api-utils";
import {
  uploadBrandingAsset,
  deleteStoredFile,
  generateBrandingUrls,
  resolveObjectKey,
} from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import { BRANDING_VALIDATION } from "@/lib/storage/validation";

// ============================================================================
// POST /api/upload/branding - Upload branding assets to R2
// ============================================================================
export const POST = withRoleAndDB(UserRole.ADMIN)(
  async (_user: AuthenticatedAccessUser, request: NextRequest) => {
    try {

      const storageConfig = await getStorageConfig();
      if (!storageConfig.configured) {
        return createErrorResponse(
          `File storage is not configured — missing ${storageConfig.missing.join(
            ", "
          )}. Set it up in Settings → Storage.`,
          500
        );
      }

      const formData = await request.formData();
      const file = formData.get("file") as File;
      const type = formData.get("type") as string; // 'logo' or 'favicon'
      const variant = formData.get("variant") as string; // 'light' or 'dark' for logos

      if (!file) {
        return createErrorResponse("No file provided", 400);
      }

      if (!type) {
        return createErrorResponse("Type is required", 400);
      }

      if (type !== "logo" && type !== "favicon") {
        return createErrorResponse("Type must be 'logo' or 'favicon'", 400);
      }

      // Validated against the same rules the upload form uses. Previously the
      // route enforced its own flat list and a 2MB cap, so a 3MB logo passed
      // the client's 5MB check and then failed here, and a favicon-only format
      // was accepted for a logo.
      const rules = BRANDING_VALIDATION[type];
      if (file.type && !rules.allowedMimeTypes.includes(file.type)) {
        return createErrorResponse(
          `Invalid file type for a ${type}. Allowed: ${rules.allowedFormats.join(
            ", "
          )}.`,
          400
        );
      }
      if (file.size > rules.maxFileSize) {
        return createErrorResponse(
          `File size must be less than ${rules.maxFileSize / 1024 / 1024}MB`,
          400
        );
      }

      // Convert file to buffer
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);

      const uploadResult = await uploadBrandingAsset(
        buffer,
        file.name,
        type,
        variant as "light" | "dark" | undefined
      );

      if (!uploadResult.success || !uploadResult.url) {
        return createErrorResponse(
          uploadResult.error || "Branding upload failed",
          500
        );
      }

      return createSuccessResponse({
        url: uploadResult.url,
        objectKey: uploadResult.objectKey,
        metadata: {
          width: uploadResult.width,
          height: uploadResult.height,
          format: uploadResult.format,
          bytes: uploadResult.bytes,
        },
        optimizedUrls: generateBrandingUrls(uploadResult.url, type),
        message: "File uploaded successfully",
      });
    } catch (error) {
      console.error("Branding upload error:", error);
      return handleApiError(error);
    }
  }
);

// ============================================================================
// DELETE /api/upload/branding - Delete branding asset from R2
// ============================================================================
export const DELETE = withRoleAndDB(UserRole.ADMIN)(
  async (_user: AuthenticatedAccessUser, request: NextRequest) => {
    try {

      const { searchParams } = new URL(request.url);
      const url = searchParams.get("url");
      const objectKey = searchParams.get("objectKey");

      // Accept either URL or objectKey
      let keyToDelete = objectKey;

      if (!keyToDelete && url) {
        // Extract objectKey from URL if provided
        keyToDelete = await resolveObjectKey(url);
      }

      if (!keyToDelete) {
        return createErrorResponse(
          "Either objectKey or url parameter is required",
          400
        );
      }

      // Report a failed cleanup rather than claiming success — otherwise a
      // stale key or misconfigured bucket silently orphans the object.
      const deleted = await deleteStoredFile(keyToDelete);
      if (!deleted) {
        return createErrorResponse(
          "The file could not be removed from storage. Check the storage settings and try again.",
          502
        );
      }

      return createSuccessResponse({
        message: "File deleted successfully",
        objectKey: keyToDelete,
      });
    } catch (error) {
      console.error("Branding delete error:", error);
      return handleApiError(error);
    }
  }
);
