/**
 * PropertyPro - Document Download API
 * API endpoint for downloading tenant documents
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { promises as fs } from "fs";
import { resolve, sep } from "path";
import { Types } from "mongoose";
import { Document, Lease } from "@/models";
import {
  AuthenticatedAccessUser,
  createErrorResponse,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import { downloadStoredFile, isStoredFileUrl } from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";

// ============================================================================
// GET /api/tenant/documents/[id]/download - Download a document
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
      const document = await Document.findOne({ _id: id, deletedAt: null });
      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      if (
        document.leaseId &&
        !(await Lease.exists({ _id: document.leaseId, deletedAt: null }))
      ) {
        return createErrorResponse("Document not found", 404);
      }

      // Check permissions based on user role
      let canAccess = false;

      if (user.isCompanyStaff) {
        // Admins and managers can access all documents
        canAccess = true;
      } else if (user.isTenant) {
        // Tenant can access if they're the uploader, the document's tenant, or have shared access
        canAccess =
          document.uploadedBy.toString() === user.id ||
          Boolean(
            tenantIdentityIds?.some(
              (tenantId) => tenantId.toString() === document.tenantId?.toString()
            )
          ) ||
          Boolean(
            document.sharedWith?.some((sharedId) => sharedId.toString() === user.id)
          );
      }

      if (!canAccess) {
        return createErrorResponse("Access denied", 403);
      }

      if (!document.fileUrl) {
        return createErrorResponse("Document file URL missing", 500);
      }

      let fileBuffer: Uint8Array;

      if (document.r2ObjectKey) {
        // Use the DB-first resolved credentials so downloads work when storage
        // is configured via Settings → Storage rather than env vars.
        const storageConfig = await getStorageConfig();
        const stored = await downloadStoredFile(
          document.r2ObjectKey,
          storageConfig
        );
        fileBuffer = stored.body;
      } else if (/^https?:\/\//i.test(document.fileUrl)) {
        // Legacy records can still be migrated through the authenticated
        // proxy, but arbitrary remote URLs are rejected to prevent SSRF.
        if (!(await isStoredFileUrl(document.fileUrl))) {
          return createErrorResponse("Untrusted document storage URL", 409);
        }
        const fileResponse = await fetch(document.fileUrl);

        if (!fileResponse.ok) {
          return createErrorResponse("Failed to fetch document file", 500);
        }

        const remoteArrayBuffer = await fileResponse.arrayBuffer();
        fileBuffer = new Uint8Array(remoteArrayBuffer);
      } else {
        // Local file stored under public/
        const normalizedPath = document.fileUrl.startsWith("/")
          ? document.fileUrl.slice(1)
          : document.fileUrl;

        if (!normalizedPath.startsWith("uploads/tenant-documents/")) {
          return createErrorResponse("Invalid local document path", 409);
        }
        const publicRoot = resolve(process.cwd(), "public");
        const absolutePath = resolve(publicRoot, normalizedPath);
        if (!absolutePath.startsWith(`${publicRoot}${sep}`)) {
          return createErrorResponse("Invalid local document path", 409);
        }

        try {
          const localBuffer = await fs.readFile(absolutePath);
          fileBuffer = localBuffer;
        } catch (readError) {
          return createErrorResponse(
            readError instanceof Error
              ? readError.message
              : "Document file not found",
            404
          );
        }
      }

      // Set appropriate headers for file download
      const headers = new Headers();
      headers.set(
        "Content-Type",
        document.mimeType || "application/octet-stream"
      );
      headers.set(
        "Content-Disposition",
        `attachment; filename="${document.name.replace(/["\r\n]/g, "_")}"`
      );
      headers.set("Content-Length", fileBuffer.byteLength.toString());
      headers.set("Cache-Control", "private, no-cache");

      return new Response(Buffer.from(fileBuffer), {
        status: 200,
        headers,
      });
    } catch (error) {
      return createErrorResponse(
        error instanceof Error ? error.message : "Failed to download document",
        500
      );
    }
  }
);
