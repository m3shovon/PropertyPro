/**
 * PropertyPro - Image Upload API
 * Handle image uploads to R2 for properties and other features
 */

import { NextRequest, NextResponse } from "next/server";
import {
  uploadMultipleFiles,
  type StorageUploadOptions,
} from "@/lib/storage";
import { validateImageFile } from "@/lib/storage/validation";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import { withPermissionAndDB } from "@/lib/api-utils";

export const POST = withPermissionAndDB("profile_management")(
  async (user: any, request: NextRequest) => {
    try {
      // Resolve storage credentials DB-first (Settings → Storage), falling
      // back to the STORAGE_* environment variables.
      const storageConfig = await getStorageConfig();
      if (!storageConfig.configured) {
        return NextResponse.json(
          {
            error: "Image storage is not configured",
            details: [
              `Missing ${storageConfig.missing.join(
                ", "
              )}. Add the credentials in Settings → Storage, or set the STORAGE_* environment variables.`,
            ],
          },
          { status: 500 }
        );
      }

      // Parse form data
      const formData = await request.formData();
      const files = formData.getAll("files") as File[];
      const requestedFolder =
        (formData.get("folder") as string) || "PropertyPro/properties";
      const folder =
        user.isCompanyStaff &&
        requestedFolder.startsWith("PropertyPro/") &&
        !requestedFolder.includes("..")
          ? requestedFolder
          : `PropertyPro/users/${user.id}/images`;
      const quality = (formData.get("quality") as string) || "auto";
      const maxWidth = formData.get("maxWidth") as string;
      const maxHeight = formData.get("maxHeight") as string;
      const crop = (formData.get("crop") as string) || "preserve";

      if (!files || files.length === 0) {
        return NextResponse.json({ error: "No files provided" }, { status: 400 });
      }

      // Validate files
      const validationErrors: string[] = [];
      files.forEach((file, index) => {
        const validation = validateImageFile(file);
        if (!validation.isValid) {
          console.error(`File validation failed for file ${index + 1}:`, {
            fileName: file.name,
            fileType: file.type,
            fileSize: file.size,
            error: validation.error,
          });
          validationErrors.push(`File ${index + 1}: ${validation.error}`);
        }
      });

      if (validationErrors.length > 0) {
        return NextResponse.json(
          { error: "Validation failed", details: validationErrors },
          { status: 400 }
        );
      }

      // Prepare upload options
      const uploadOptions: StorageUploadOptions = {
        folder,
        quality,
      };

      // Add size constraints if provided
      if (maxWidth || maxHeight) {
        uploadOptions.width = maxWidth ? parseInt(maxWidth) : undefined;
        uploadOptions.height = maxHeight ? parseInt(maxHeight) : undefined;
        uploadOptions.crop = crop; // Use the crop mode from form data
      }

      // Upload files using the resolved (DB-first) storage credentials.
      const results = await uploadMultipleFiles(
        files,
        uploadOptions,
        storageConfig
      );

      // Check for upload errors
      const errors = results.filter((result) => !result.success);
      if (errors.length > 0) {
        console.error("Upload errors:", errors);
        return NextResponse.json(
          {
            error: "Some uploads failed",
            details: errors.map((e) => e.error),
            partialResults: results,
          },
          { status: 207 } // Multi-status
        );
      }

      // Return successful results
      const successResults = results.map((result) => ({
        url: result.url,
        objectKey: result.objectKey,
        width: result.width,
        height: result.height,
        format: result.format,
        bytes: result.bytes,
      }));

      const response = NextResponse.json({
        success: true,
        images: successResults,
        count: successResults.length,
      });

      // Add CORS headers for production
      response.headers.set("Access-Control-Allow-Credentials", "true");

      return response;
    } catch (error) {
      console.error("Upload error:", error);
      return NextResponse.json(
        {
          error: "Internal server error",
          details: error instanceof Error ? error.message : "Unknown error",
        },
        { status: 500 }
      );
    }
  }
);

// Handle OPTIONS request for CORS
export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get("origin") || "*";

  return new NextResponse(null, {
    status: 200,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Cookie",
      "Access-Control-Allow-Credentials": "true",
    },
  });
}
