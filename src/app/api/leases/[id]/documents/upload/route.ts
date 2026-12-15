/**
 * PropertyPro - Lease Document Upload API
 * API endpoint for uploading documents specifically for leases to R2
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Document, Lease } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  isValidObjectId,
  withAccessAndDB,
} from "@/lib/api-utils";
import {
  deleteStoredFile,
  uploadFile,
  STORAGE_FOLDERS,
} from "@/lib/storage";
import { getStorageConfig } from "@/lib/services/storage-config.service";
import {
  LEASE_DOCUMENT_UPLOAD_ACCESS,
  isLeaseTenantUser,
} from "@/lib/lease-access";
import { toSafeDocumentView } from "@/lib/documents/document-view";

// ============================================================================
// POST /api/leases/[id]/documents/upload - Upload documents for a lease
// ============================================================================

export const POST = withAccessAndDB(LEASE_DOCUMENT_UPLOAD_ACCESS)(
  async (
    user: AuthenticatedAccessUser,
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
  ) => {
    try {
      const { id } = await params;

    if (!isValidObjectId(id)) {
      return createErrorResponse("Invalid lease ID", 400);
    }

    // Resolved per request (DB-first, env fallback) rather than once at module
    // load, so credentials saved in Settings → Storage take effect without a
    // restart.
    const storageConfig = await getStorageConfig();
    if (!storageConfig.configured) {
      return createErrorResponse(
        `File storage is not configured — missing ${storageConfig.missing.join(
          ", "
        )}. Set it up in Settings → Storage.`,
        500
      );
    }

    // Find the lease
    const lease = await Lease.findOne({ _id: id, deletedAt: null });
    if (!lease) {
      return createErrorResponse("Lease not found", 404);
    }

    // Check permissions - tenants can only upload to their own leases
    if (user.isTenant && !isLeaseTenantUser(user, lease)) {
      return createErrorResponse("Access denied", 403);
    }

    const formData = await request.formData();
    const files = formData.getAll("files") as File[];
    const incomingType = (formData.get("type") as string) || "lease";
    const incomingCategory = (formData.get("category") as string) || "lease";
    const description = (formData.get("description") as string) || "";
    const tagsString = (formData.get("tags") as string) || "";

    // Sanitize document type/category to match model enums
    const allowedDocTypes = [
      "lease",
      "receipt",
      "notice",
      "insurance",
      "identification",
      "income",
      "maintenance",
      "inspection",
      "other",
    ];
    const allowedDocCategories = [
      "lease",
      "payments",
      "maintenance",
      "insurance",
      "identification",
      "notices",
      "general",
    ];

    const type = allowedDocTypes.includes(incomingType)
      ? incomingType
      : "lease";
    const category = allowedDocCategories.includes(incomingCategory)
      ? incomingCategory
      : "lease";

    if (files.length === 0) {
      return createErrorResponse("No files provided", 400);
    }

    // Validate file types and sizes - Support PDFs and images
    const allowedTypes = [
      "application/pdf",
      "image/jpeg",
      "image/jpg",
      "image/png",
      "image/webp",
      "image/avif",
    ];

    const maxFileSize = 10 * 1024 * 1024; // 10MB
    const maxFiles = 10;

    const canonicalDocumentCount = await Document.countDocuments({
      leaseId: lease._id,
      deletedAt: null,
    });
    const existingDocumentCount = Math.max(
      lease.documents?.length ?? 0,
      canonicalDocumentCount
    );

    if (files.length > maxFiles - existingDocumentCount) {
      return createErrorResponse(
        `This lease can have at most ${maxFiles} documents (${existingDocumentCount} already attached)`,
        409
      );
    }

    for (const file of files) {
      if (!allowedTypes.includes(file.type)) {
        return createErrorResponse(
          `File type not allowed. Allowed types: PDF, PNG, JPG, JPEG, WEBP, AVIF. Received: ${file.type}`,
          400
        );
      }

      if (file.size > maxFileSize) {
        return createErrorResponse(
          `File ${file.name} exceeds maximum size of 10MB`,
          400
        );
      }
    }

    // Parse tags
    const tags = tagsString
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    const uploadedDocuments: Array<InstanceType<typeof Document>> = [];
    const uploadedObjectKeys: string[] = [];
    const documentUrls: string[] = [];

    try {
      // Upload each file. If any step fails, every object and database row
      // created by this request is rolled back below.
      for (const file of files) {
        let uploadResult: {
          url?: string;
          objectKey?: string;
          success: boolean;
          error?: string;
        };

        uploadResult = await uploadFile(
          file,
          {
            folder: `${STORAGE_FOLDERS.leaseDocuments}/${lease._id}`,
            quality: 85,
          },
          storageConfig
        );

        if (!uploadResult.success || !uploadResult.url) {
          throw new Error(uploadResult.error || "Document upload failed");
        }
        if (uploadResult.objectKey) {
          uploadedObjectKeys.push(uploadResult.objectKey);
        }

        // Create document record
        const document = new Document({
          name: file.name,
          description: description || `${type} document for lease`,
          type,
          category,
          fileUrl: "/pending-private-document",
          fileSize: file.size,
          mimeType: file.type,
          uploadedBy: user.id,
          leaseId: lease._id,
          propertyId: lease.propertyId,
          tenantId: lease.tenantId,
          tags,
          status: "active",
          isRequired: false,
          r2ObjectKey: uploadResult.objectKey,
        });
        document.fileUrl = `/api/tenant/documents/${document._id}/download`;

        await document.save();

        // Populate the response
        await document.populate("uploadedBy", "firstName lastName");

        uploadedDocuments.push(document);
        documentUrls.push(document.fileUrl);
      }

      // Atomically enforce the total cap so concurrent upload requests cannot
      // both pass the preflight count and overfill the lease mirror.
      const linked = await Lease.updateOne(
        {
          _id: lease._id,
          $expr: {
            $lte: [
              { $size: { $ifNull: ["$documents", []] } },
              maxFiles - documentUrls.length,
            ],
          },
        },
        { $push: { documents: { $each: documentUrls } } }
      );
      if (linked.modifiedCount !== 1) {
        throw new Error(
          "Document limit changed during upload; refresh and try again"
        );
      }

      lease.documents = [...(lease.documents || []), ...documentUrls];

      return createSuccessResponse(
        {
          message: `Successfully uploaded ${uploadedDocuments.length} document(s)`,
          documents: uploadedDocuments.map(toSafeDocumentView),
          lease: {
            id: lease._id,
            documents: lease.documents,
          },
        },
        "Lease documents uploaded successfully"
      );
    } catch (uploadError) {
      await Promise.allSettled(
        uploadedObjectKeys.map((objectKey) =>
          deleteStoredFile(objectKey, storageConfig)
        )
      );
      if (uploadedDocuments.length > 0) {
        await Document.deleteMany({
          _id: { $in: uploadedDocuments.map((document) => document._id) },
        });
      }

      return createErrorResponse(
        `Lease document upload failed: ${
          uploadError instanceof Error ? uploadError.message : "Unknown error"
        }`,
        500
      );
    }
    } catch (error) {
      return handleApiError(error);
    }
  }
);
