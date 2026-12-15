/**
 * PropertyPro - Individual Document API Routes
 * Operations for individual documents
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Document } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import { deleteStoredFile } from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import { Types } from "mongoose";
import { promises as fs } from "fs";
import { resolve, sep } from "path";
import { toSafeDocumentView } from "@/lib/documents/document-view";

function includesId(values: Types.ObjectId[] | undefined, value: unknown) {
  return values?.some((id) => id.toString() === String(value)) ?? false;
}

// ============================================================================
// GET /api/tenant/documents/[id] - Get a specific document
// ============================================================================

export const GET = withPermissionAndDB("document_access")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    {
      params,
      tenantIdentityIds,
    }: { params: Promise<{ id: string }>; tenantIdentityIds?: Types.ObjectId[] }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid document ID", 400);
      }

      // Find the document
      const document = await Document.findOne({ _id: id, deletedAt: null })
        .populate("uploadedBy", "firstName lastName email");

      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      // Check permissions - user must be the uploader, tenant, or have shared access
      const canAccess =
        document.uploadedBy._id.toString() === user.id ||
        includesId(tenantIdentityIds, document.tenantId) ||
        document.sharedWith?.some((id) => id.toString() === user.id);

      if (!canAccess) {
        return createErrorResponse("Access denied", 403);
      }

      return createSuccessResponse({ document: toSafeDocumentView(document) });
    } catch (error) {
      return handleApiError(error, "Failed to fetch document");
    }
  }
);

// ============================================================================
// PUT /api/tenant/documents/[id] - Update document metadata
// ============================================================================

export const PUT = withPermissionAndDB("document_access")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid document ID", 400);
      }

      const { success, data: body } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse("Invalid request body", 400);
      }

      const { name, description, type, category, tags } = body;

      // Find the document
      const document = await Document.findOne({ _id: id, deletedAt: null });
      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      // Check permissions - only uploader can update
      if (document.uploadedBy.toString() !== user.id) {
        return createErrorResponse(
          "Only the uploader can update this document",
          403
        );
      }

      // Update document metadata
      if (name) document.name = name;
      if (description !== undefined) document.description = description;
      if (type) document.type = type;
      if (category) document.category = category;
      if (tags) {
        document.tags = Array.isArray(tags)
          ? tags
          : tags
              .split(",")
              .map((tag: string) => tag.trim())
              .filter((tag: string) => tag.length > 0);
      }

      await document.save();

      // Populate and return updated document
      await document.populate("uploadedBy", "firstName lastName email");

      return createSuccessResponse(
        {
          document: toSafeDocumentView(document),
        },
        "Document updated successfully"
      );
    } catch (error) {
      return handleApiError(error, "Failed to update document");
    }
  }
);

// ============================================================================
// DELETE /api/tenant/documents/[id] - Delete a document
// ============================================================================

export const DELETE = withPermissionAndDB("document_access")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

      if (!isValidObjectId(id)) {
        return createErrorResponse("Invalid document ID", 400);
      }

      // Find the document
      const document = await Document.findOne({ _id: id, deletedAt: null });
      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      // Check permissions - only uploader can delete
      if (document.uploadedBy.toString() !== user.id) {
        return createErrorResponse(
          "Only the uploader can delete this document",
          403
        );
      }

      // Commit the authorization-visible deletion first. Storage cleanup is
      // best-effort and can be retried without leaving a live record pointing
      // at a missing object.
      document.deletedAt = new Date();
      await document.save();

      let warningMessage: string | null = null;
      if (document.r2ObjectKey) {
        try {
          // Delete against the DB-first resolved credentials so the object is
          // removed from the same bucket the upload used (env or DB).
          const storageConfig = await getStorageConfig();
          const deleted = await deleteStoredFile(
            document.r2ObjectKey,
            storageConfig
          );
          if (!deleted) {
            warningMessage = "Failed to delete file from storage";
          }
        } catch (storageError) {
          warningMessage =
            storageError instanceof Error
              ? storageError.message
              : "Remote asset deletion failed";
          // Continue with database deletion even if storage fails
        }
      } else if (document.fileUrl.startsWith("/uploads/tenant-documents/")) {
        try {
          const publicRoot = resolve(process.cwd(), "public");
          const localPath = resolve(publicRoot, document.fileUrl.slice(1));
          if (!localPath.startsWith(`${publicRoot}${sep}`)) {
            throw new Error("Invalid local document path");
          }
          await fs.unlink(localPath);
        } catch (localError) {
          warningMessage =
            localError instanceof Error
              ? localError.message
              : "Local asset deletion failed";
        }
      }

      const response = createSuccessResponse(
        null,
        warningMessage
          ? "Document deleted successfully with remote cleanup warning"
          : "Document deleted successfully"
      );
      if (warningMessage) {
        response.headers.set("x-propertypro-warning", warningMessage);
      }
      return response;
    } catch (error) {
      return handleApiError(error, "Failed to delete document");
    }
  }
);
