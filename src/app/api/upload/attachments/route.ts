import { NextRequest } from "next/server";
import { saveUpload, STORAGE_FOLDERS } from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import {
  withPermissionAndDB,
  createErrorResponse,
  createSuccessResponse,
} from "@/lib/api-utils";

// Allowed file types for property attachments
const ALLOWED_ATTACHMENT_TYPES = [
  // Documents
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",

  // Images
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",

  // Archives
  "application/zip",
  "application/x-rar-compressed",
  "application/x-7z-compressed",
];

// Size is governed by the admin's "maximum file size" setting, enforced in
// uploadFile(); only the per-request count is specific to this route.
const MAX_FILES_PER_REQUEST = 5;

export const POST = withPermissionAndDB("document_management")(async (
  user: any,
  request: NextRequest
) => {
  try {
    const formData = await request.formData();
    const files = formData.getAll("files") as File[];

    if (!files || files.length === 0) {
      return createErrorResponse("No files provided", 400);
    }

    if (files.length > MAX_FILES_PER_REQUEST) {
      return createErrorResponse(
        `Cannot upload more than ${MAX_FILES_PER_REQUEST} files at once`,
        400
      );
    }

    const uploadResults = [];
    const errors = [];

    for (const file of files) {
      // Validate file type
      if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type)) {
        errors.push(`File ${file.name}: Unsupported file type ${file.type}`);
        continue;
      }

      // Size is checked inside saveUpload() against the admin's configured
      // limit, so it cannot drift from what the settings screen shows.

      // Upload through the storage service, which routes to whichever
      // S3-compatible provider is active.
      try {
        const uploadResult = await saveUpload(file, undefined, {
          folder: STORAGE_FOLDERS.attachments,
        });
        uploadResults.push({
          fileName: file.name,
          fileUrl: uploadResult.url,
          fileSize: uploadResult.size || file.size,
          fileType: file.type,
          uploadedAt: new Date(),
          uploadedBy: user.id,
        });
      } catch (uploadError) {
        errors.push(
          `File ${file.name}: ${
            uploadError instanceof Error
              ? uploadError.message
              : String(uploadError)
          }`
        );
      }
    }

    if (uploadResults.length === 0) {
      return createErrorResponse(
        `Failed to upload any files. Errors: ${errors.join(", ")}`,
        400
      );
    }

    const response = {
      attachments: uploadResults,
      errors: errors.length > 0 ? errors : undefined,
    };

    return createSuccessResponse(response, "Files uploaded successfully");
  } catch (error) {
    console.error("File upload error:", error);
    return createErrorResponse("Failed to upload files", 500);
  }
});

// Get upload configuration
export const GET = withPermissionAndDB("document_management")(async (
  user: any,
  request: NextRequest
) => {
  try {
    const { maxFileSizeMB } = await getStorageConfig();
    const config = {
      maxFileSize: maxFileSizeMB * 1024 * 1024,
      maxFilesPerRequest: MAX_FILES_PER_REQUEST,
      allowedTypes: ALLOWED_ATTACHMENT_TYPES,
      uploadUrl: "/api/upload/attachments",
    };

    return createSuccessResponse(config, "Upload configuration retrieved");
  } catch (error) {
    console.error("Get upload config error:", error);
    return createErrorResponse("Failed to get upload configuration", 500);
  }
});
