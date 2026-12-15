/**
 * PropertyPro - Tenant Tickets API Routes
 * Simplified ticket creation endpoint for tenants
 */

import { NextRequest } from "next/server";
import { Lease, Ticket } from "@/models";
import { UserRole, TicketStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  createPaginationInfo,
  parsePaginationParams,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { ticketSchema, validateSchema } from "@/lib/validations";
import { tenantCanReferenceAllDocuments } from "@/lib/tenant-document-access";
import { isTenantDocumentLink } from "@/lib/tenant-document-links";
import { isManagedStorageUrl } from "@/lib/storage/url";
import { getStorageConfig } from "@/lib/services/storage-config.service";

// Tenant ticket attachments come from the shared ticket form, which uploads
// images via /api/upload/images and stores their URLs (same as the landlord
// flow). Allowed values are exactly: an owned tenant-document download link
// (ownership verified by the caller), an image URL from this deployment's
// configured object store, or a same-origin app-relative path. Anything else —
// a foreign host, a protocol-relative "//host" URL, or a javascript:/data: URL
// — is rejected so a tenant cannot store arbitrary external content that is
// later rendered in the staff view.
//
// `isManaged` is injected rather than resolved here so the check stays
// synchronous and the caller resolves the storage config once per request.
function classifyTicketAttachments(
  urls: unknown[],
  isManaged: (url: string) => boolean
): {
  documentLinks: string[];
  valid: boolean;
} {
  const documentLinks: string[] = [];
  for (const url of urls) {
    if (typeof url !== "string" || !url) {
      return { documentLinks, valid: false };
    }
    if (isTenantDocumentLink(url)) {
      documentLinks.push(url);
      continue;
    }
    // Same-origin app-relative path ("/media/…") — but not protocol-relative
    // "//evil.com", which the browser resolves to a foreign host.
    const isAppRelative = url.startsWith("/") && !url.startsWith("//");
    if (isAppRelative || isManaged(url)) {
      continue;
    }
    return { documentLinks, valid: false };
  }
  return { documentLinks, valid: true };
}

// ============================================================================
// GET /api/tenant/tickets - Get tenant's own tickets
// ============================================================================

export const GET = withPermissionAndDB("maintenance_requests")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { searchParams } = new URL(request.url);
      const paginationParams = parsePaginationParams(searchParams);

      const query: Record<string, unknown> = {
        tenantId: user.id,
      };

      const status = searchParams.get("status");
      if (status) {
        query.status = status;
      }

      const category = searchParams.get("category");
      if (category) {
        query.category = category;
      }

      if (paginationParams.search) {
        query.$or = [
          { title: { $regex: paginationParams.search, $options: "i" } },
          { description: { $regex: paginationParams.search, $options: "i" } },
          { ticketNumber: { $regex: paginationParams.search, $options: "i" } },
        ];
      }

      const { page = 1, limit = 12 } = paginationParams;
      const skip = (page - 1) * limit;

      const [tickets, total] = await Promise.all([
        Ticket.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .populate("propertyId", "name address")
          .populate("assignedTo", "firstName lastName avatar")
          .lean(),
        Ticket.countDocuments(query),
      ]);

      const pagination = createPaginationInfo(page, limit, total);

      return createSuccessResponse(
        tickets,
        "Tickets fetched successfully",
        pagination
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);

// ============================================================================
// POST /api/tenant/tickets - Create ticket as tenant
// ============================================================================

export const POST = withPermissionAndDB("maintenance_requests")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const body = await parseRequestBody(request);
      if (!body.success) {
        return createErrorResponse(body.error!, 400);
      }

      const ticketData = {
        ...body.data,
        tenantId: user.id,
        createdBy: {
          userId: user.id,
          role: user.originalRole,
        },
      };

      const validation = validateSchema(ticketSchema, ticketData);
      if (!validation.success) {
        return createErrorResponse(validation.errors.join(", "), 400);
      }

      const attachments = validation.data.attachments ?? [];
      const storageConfig = await getStorageConfig();
      const { documentLinks, valid } = classifyTicketAttachments(
        attachments,
        (url) => isManagedStorageUrl(url, storageConfig)
      );
      if (!valid) {
        return createErrorResponse("Invalid ticket attachment", 400);
      }
      // Only tenant-document links carry access control; verify ownership of
      // any that were referenced. Plain uploaded-image URLs need no such check.
      if (
        documentLinks.length > 0 &&
        !(await tenantCanReferenceAllDocuments(user.id, documentLinks))
      ) {
        return createErrorResponse(
          "Ticket attachments must be documents available to you",
          403
        );
      }

      if (validation.data.propertyId) {
        const activeLease = await Lease.exists({
          tenantId: user.id,
          propertyId: validation.data.propertyId,
          ...(validation.data.unitId ? { unitId: validation.data.unitId } : {}),
          status: "active",
          deletedAt: null,
        });
        if (!activeLease) {
          return createErrorResponse(
            "Tickets for a property or unit require an active lease",
            403
          );
        }
      }

      const ticket = await Ticket.create({
        ...validation.data,
        status: TicketStatus.OPEN,
      });

      const populated = await Ticket.findById(ticket._id)
        .populate("propertyId", "name address")
        .populate("tenantId", "firstName lastName email avatar")
        .populate("createdBy.userId", "firstName lastName email avatar");

      return createSuccessResponse(populated, "Ticket created successfully");
    } catch (error) {
      return handleApiError(error);
    }
  }
);
