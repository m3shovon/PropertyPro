/**
 * PropertyPro - Lease Document Management API
 * API endpoint for managing individual lease documents
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Document, Lease } from "@/models";
import { UserRole } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withAccessAndDB,
  withPermissionAndDB,
  isValidObjectId,
} from "@/lib/api-utils";
import { deleteStoredFile } from "@/lib/storage";
import {
  LEASE_DOCUMENT_READ_ACCESS,
  canManageLeaseDocuments,
  isLeaseTenantUser,
} from "@/lib/lease-access";
import { toSafeDocumentView } from "@/lib/documents/document-view";
import { withOptionalTransaction } from "@/lib/optional-transaction";

// ============================================================================
// DELETE /api/leases/[id]/documents/[documentId] - Delete a lease document
// ============================================================================

// Destroying a stored document (and its object-store blob) is its own grant.
export const DELETE = withPermissionAndDB("document_delete")(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string; documentId: string }> }
  ) => {
    try {
      const { id, documentId } = await params;

      if (!isValidObjectId(id) || !isValidObjectId(documentId)) {
        return createErrorResponse("Invalid lease ID or document ID", 400);
      }

      // Find the lease
      const lease = await Lease.findOne({ _id: id, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      if (!canManageLeaseDocuments(user)) {
        return createErrorResponse("Insufficient permissions", 403);
      }

      // Find the document
      const document = await Document.findOne({
        _id: documentId,
        deletedAt: null,
      });
      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      // Verify document belongs to this lease
      if (document.leaseId?.toString() !== lease._id.toString()) {
        return createErrorResponse(
          "Document does not belong to this lease",
          400
        );
      }

      await withOptionalTransaction(async (session) => {
        await Promise.all([
          Lease.updateOne(
            { _id: lease._id },
            { $pull: { documents: document.fileUrl } },
            { session }
          ),
          Document.updateOne(
            { _id: document._id, leaseId: lease._id, deletedAt: null },
            { $set: { deletedAt: new Date() } },
            { session }
          ),
        ]);
      });

      let storageCleanupWarning: string | undefined;
      if (document.r2ObjectKey) {
        try {
          const deleted = await deleteStoredFile(document.r2ObjectKey);
          if (!deleted) {
            storageCleanupWarning =
              "Document was removed from the lease, but storage cleanup must be retried";
          }
        } catch (storageError) {
          console.error(
            "Failed to delete lease document from storage:",
            storageError
          );
          storageCleanupWarning =
            "Document was removed from the lease, but storage cleanup must be retried";
        }
      }

      return createSuccessResponse({
        message: "Document deleted successfully",
        documentId: document._id,
        lease: {
          id: lease._id,
          documents: lease.documents.filter(
            (url) => url !== document.fileUrl
          ),
        },
        ...(storageCleanupWarning
          ? { warnings: [storageCleanupWarning] }
          : {}),
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// GET /api/leases/[id]/documents/[documentId] - Get a specific lease document
// ============================================================================

export const GET = withAccessAndDB(LEASE_DOCUMENT_READ_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string; documentId: string }> }
  ) => {
    try {
      const { id, documentId } = await params;

      if (!isValidObjectId(id) || !isValidObjectId(documentId)) {
        return createErrorResponse("Invalid lease ID or document ID", 400);
      }

      // Find the lease
      const lease = await Lease.findOne({ _id: id, deletedAt: null });
      if (!lease) {
        return createErrorResponse("Lease not found", 404);
      }

      // Check permissions - tenants can only access their own lease documents
      if (user.isTenant && !isLeaseTenantUser(user, lease)) {
        return createErrorResponse("Access denied", 403);
      }

      // Find the document
      const document = await Document.findOne({
        _id: documentId,
        deletedAt: null,
      })
        .populate("uploadedBy", "firstName lastName")
        .populate("leaseId", "startDate endDate")
        .populate("propertyId", "name address")
        .populate("tenantId", "userId");

      if (!document) {
        return createErrorResponse("Document not found", 404);
      }

      // Verify document belongs to this lease
      if (document.leaseId?._id.toString() !== lease._id.toString()) {
        return createErrorResponse(
          "Document does not belong to this lease",
          400
        );
      }

      return createSuccessResponse({
        document: toSafeDocumentView(document),
        lease: {
          id: lease._id,
          startDate: lease.startDate,
          endDate: lease.endDate,
        },
      });
    } catch (error) {
      return handleApiError(error);
    }
  }
);
