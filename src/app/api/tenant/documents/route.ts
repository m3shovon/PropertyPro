/**
 * PropertyPro - Tenant Documents API
 * API endpoints for tenant document management
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Document } from "@/models";
import { Types } from "mongoose";
import { toSafeDocumentView } from "@/lib/documents/document-view";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
  parsePaginationParams,
} from "@/lib/api-utils";

// ============================================================================
// GET /api/tenant/documents - Get tenant's documents
// ============================================================================

export const GET = withPermissionAndDB("document_access")(
  async (user: AuthenticatedAccessUser, request: NextRequest, context?: { tenantIdentityIds?: Types.ObjectId[] }) => {
    try {
      const { searchParams } = new URL(request.url);

      // Parse pagination parameters
      const { page = 1, limit = 12 } = parsePaginationParams(searchParams);

      // Get filters
      const type = searchParams.get("type");
      const status = searchParams.get("status");
      const category = searchParams.get("category");
      const search = searchParams.get("search");

      const tenantIds = context?.tenantIdentityIds?.length
        ? context.tenantIdentityIds
        : [new Types.ObjectId(user.id)];

      // Build query
      let query: any = {
        $or: [
          { uploadedBy: user.id },
          { tenantId: { $in: tenantIds } },
          { sharedWith: user.id },
        ],
      };

      if (type && type !== "all") {
        query.type = type;
      }

      if (status && status !== "all") {
        query.status = status;
      }

      if (category && category !== "all") {
        query.category = category;
      }

      if (search) {
        query.$and = query.$and || [];
        query.$and.push({
          $or: [
            { name: { $regex: search, $options: "i" } },
            { description: { $regex: search, $options: "i" } },
            { tags: { $in: [new RegExp(search, "i")] } },
          ],
        });
      }

      // Get documents with pagination
      const documents = await Document.find(query)
        .populate("uploadedBy", "firstName lastName")
        .sort({ uploadedAt: -1, createdAt: -1 })
        .limit(limit)
        .skip((page - 1) * limit);

      const totalDocuments = await Document.countDocuments(query);
      const totalPages = Math.ceil(totalDocuments / limit);
      const safeDocuments = documents.map(toSafeDocumentView);

      return createSuccessResponse({
        documents: safeDocuments,
        pagination: {
          page,
          limit,
          total: totalDocuments,
          pages: totalPages,
        },
      });
    } catch (error) {
      return handleApiError(error, "Failed to fetch documents");
    }
  }
);
