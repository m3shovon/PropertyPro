/**
 * PropertyPro - File Upload API Route
 * Handle file uploads for avatars, logos, and documents
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import {
  withPermissionAndDB,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
} from "@/lib/api-utils";
import {
  deleteStoredFile,
  isLegacyLocalUrl,
  resolveObjectKey,
  uploadFile,
} from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import { Document, User } from "@/models";

// File-type rules for this route. The size ceiling is not here: it comes from
// the admin's "maximum file size" setting and is enforced in uploadFile().
const UPLOAD_CONFIG = {
  allowedImageTypes: [
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/svg+xml",
  ],
  allowedDocumentTypes: [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
};

/**
 * Validate file type and size
 */
function validateFile(
  file: File,
  uploadType: string
): { isValid: boolean; error?: string } {
  // Check file type based on upload type
  const allowedTypes =
    uploadType === "document"
      ? [
          ...UPLOAD_CONFIG.allowedImageTypes,
          ...UPLOAD_CONFIG.allowedDocumentTypes,
        ]
      : UPLOAD_CONFIG.allowedImageTypes;

  if (!allowedTypes.includes(file.type)) {
    return {
      isValid: false,
      error: `File type ${file.type} is not allowed`,
    };
  }

  return { isValid: true };
}

async function canDeleteOwnedUpload(user: any, fileUrl: string): Promise<boolean> {
  const currentUser = await User.findById(user.id).select("avatar").lean();
  if (currentUser?.avatar === fileUrl) return true;

  // Legacy local URLs resolve to an "uploads/..." key, but pre-3.1 Document
  // rows store those under `fileUrl` with no `r2ObjectKey` — look them up the
  // way they were written, or replacing one would report "you do not own this".
  const objectKey = isLegacyLocalUrl(fileUrl)
    ? null
    : await resolveObjectKey(fileUrl);
  if (
    objectKey &&
    (objectKey.startsWith(`PropertyPro/users/${user.id}/images/`) ||
      (user.permissions?.includes("document_management") &&
        objectKey.includes(`/${user.id}/`)))
  ) {
    return true;
  }
  const documentQuery = objectKey
    ? { r2ObjectKey: objectKey }
    : { fileUrl };
  const document = await Document.findOne(documentQuery)
    .select("uploadedBy")
    .lean();
  if (!document) return false;

  return (
    document.uploadedBy?.toString() === user.id ||
    (user.isCompanyStaff && user.permissions?.includes("document_management"))
  );
}

async function deleteOwnedUpload(user: any, fileUrl: string): Promise<void> {
  if (!(await canDeleteOwnedUpload(user, fileUrl))) {
    throw new Error("You do not own this upload");
  }

  // Legacy local assets are intentionally not deleted here; keeping filesystem
  // access out of this public route removes path-traversal risk entirely.
  if (isLegacyLocalUrl(fileUrl)) return;

  // A URL outside our own storage (an OAuth or Gravatar avatar, say) simply
  // has nothing to clean up. Throwing here would turn a successful upload into
  // a 500 — this runs *after* the new object is written — and strand it.
  const objectKey = await resolveObjectKey(fileUrl);
  if (!objectKey) return;
  await deleteStoredFile(objectKey);
}

// ============================================================================
// POST /api/upload - Upload files
// ============================================================================
export const POST = withPermissionAndDB([
  "profile_management",
  "document_management",
])(async (user: any, request: NextRequest) => {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File;
    const uploadType = formData.get("type") as string;
    const oldFileUrl = formData.get("oldFileUrl") as string;
    const folder = (formData.get("folder") as string) || "";

    if (!file) {
      return createErrorResponse("No file provided", 400);
    }

    if (!uploadType) {
      return createErrorResponse("Upload type is required", 400);
    }

    // Validate upload type
    const validTypes = ["avatar", "logo", "favicon", "document"];
    if (!validTypes.includes(uploadType)) {
      return createErrorResponse("Invalid upload type", 400);
    }

    if (
      (uploadType === "logo" || uploadType === "favicon") &&
      !user.isAdmin
    ) {
      return createErrorResponse("Administrator access required", 403);
    }
    if (
      uploadType === "document" &&
      !user.permissions?.includes("document_management")
    ) {
      return createErrorResponse(
        "Use the tenant document upload workflow for private documents",
        403
      );
    }

    // Validate file
    const validation = validateFile(file, uploadType);
    if (!validation.isValid) {
      return createErrorResponse(validation.error!, 400);
    }

    const storageConfig = await getStorageConfig();
    if (!storageConfig.configured) {
      return createErrorResponse(
        `File storage is not configured — missing ${storageConfig.missing.join(
          ", "
        )}. Set it up in Settings → Storage.`,
        500
      );
    }

    const requestedFolder = folder.trim();
    const safeFolder =
      uploadType === "avatar"
        ? `PropertyPro/users/${user.id}/images`
        : uploadType === "document"
        ? (
        user.isCompanyStaff &&
        requestedFolder.startsWith("PropertyPro/") &&
        !requestedFolder.includes("..")
          ? requestedFolder
              .replace(/\/+$/, "")
              .concat(`/${user.id}`)
          : `PropertyPro/uploads/documents/${user.id}`
          )
        : `PropertyPro/branding/${uploadType}s`;
    const uploadResult = await uploadFile(
      file,
      { folder: safeFolder, quality: 85 },
      storageConfig
    );

    if (!uploadResult.success || !uploadResult.url) {
      // An oversized file is the caller's problem; a broken backend is ours.
      return createErrorResponse(
        uploadResult.error || "Upload failed",
        uploadResult.reason === "too_large" ? 400 : 500
      );
    }

    if (oldFileUrl) {
      await deleteOwnedUpload(user, oldFileUrl);
    }

    return createSuccessResponse({
      url: uploadResult.url,
      filename: uploadResult.objectKey?.split("/").pop() || "",
      objectKey: uploadResult.objectKey,
      originalName: file.name,
      size: uploadResult.bytes ?? file.size,
      type: file.type,
      uploadType,
      storage: storageConfig.provider,
      message: "File uploaded successfully",
    });
  } catch (error) {
    console.error("Upload error:", error);
    return handleApiError(error);
  }
});

// ============================================================================
// DELETE /api/upload - Delete files
// ============================================================================
export const DELETE = withPermissionAndDB([
  "profile_management",
  "document_management",
])(async (user: any, request: NextRequest) => {
  try {
    const { searchParams } = new URL(request.url);
    const fileUrl = searchParams.get("url");

    if (!fileUrl) {
      return createErrorResponse("File URL is required", 400);
    }

    await deleteOwnedUpload(user, fileUrl);

    return createSuccessResponse({
      message: "File deleted successfully",
    });
  } catch (error) {
    console.error("Delete error:", error);
    return handleApiError(error);
  }
});

// ============================================================================
// GET /api/upload - Get upload configuration
// ============================================================================
export async function GET() {
  try {
    const { maxFileSizeMB } = await getStorageConfig();
    return createSuccessResponse({
      maxFileSize: maxFileSizeMB * 1024 * 1024,
      allowedImageTypes: UPLOAD_CONFIG.allowedImageTypes,
      allowedDocumentTypes: UPLOAD_CONFIG.allowedDocumentTypes,
    });
  } catch (error) {
    console.error("Get upload config error:", error);
    return handleApiError(error);
  }
}
