/**
 * PropertyPro - Contact Inquiry Detail API
 * Read, triage (status / assignment / read state) and soft-delete one inquiry.
 */

import { NextRequest } from "next/server";
import { ContactInquiry, User } from "@/models";
import { InquiryStatus } from "@/types";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  isValidObjectId,
  parseRequestBody,
  withAccessAndDB,
} from "@/lib/api-utils";
import { inquiryUpdateSchema, validateSchema } from "@/lib/validations";
import { INQUIRY_ACCESS } from "@/lib/services/contact-inquiry.service";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

async function resolveId(context: RouteContext | undefined) {
  const params = await context?.params;
  return params?.id ?? "";
}

const populated = (query: any) =>
  query
    .populate("assignedTo", "firstName lastName email avatar")
    .populate("replies.userId", "firstName lastName email avatar");

// ============================================================================
// GET /api/inquiries/[id] - Fetch one inquiry
// ============================================================================

export const GET = withAccessAndDB(INQUIRY_ACCESS)(async (
  _user: AuthenticatedAccessUser,
  _request: NextRequest,
  context?: RouteContext,
) => {
  try {
    const id = await resolveId(context);
    if (!isValidObjectId(id)) {
      return createErrorResponse("Invalid inquiry id", 400);
    }

    const inquiry = await populated(ContactInquiry.findById(id)).lean();
    if (!inquiry) {
      return createErrorResponse("Inquiry not found", 404);
    }

    return createSuccessResponse(
      { ...inquiry, id: String((inquiry as any)._id) },
      "Inquiry fetched successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// PATCH /api/inquiries/[id] - Update status, assignment or read state
// ============================================================================

export const PATCH = withAccessAndDB(INQUIRY_ACCESS)(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
  context?: RouteContext,
) => {
  try {
    const id = await resolveId(context);
    if (!isValidObjectId(id)) {
      return createErrorResponse("Invalid inquiry id", 400);
    }

    const body = await parseRequestBody(request);
    if (!body.success) {
      return createErrorResponse(body.error ?? "Invalid request body", 400);
    }

    const validation = validateSchema(inquiryUpdateSchema, body.data);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

    const inquiry = await ContactInquiry.findById(id);
    if (!inquiry) {
      return createErrorResponse("Inquiry not found", 404);
    }

    const { status, assignedTo, read } = validation.data;

    if (status) {
      inquiry.status = status;
      // closedAt is stamped by the model hook; reopening clears it here so a
      // reopened inquiry doesn't report a close date in the past.
      if (status !== InquiryStatus.CLOSED) {
        inquiry.closedAt = undefined;
      }
    }

    if (assignedTo !== undefined) {
      if (assignedTo === null || assignedTo === "") {
        inquiry.assignedTo = undefined;
      } else {
        if (!isValidObjectId(assignedTo)) {
          return createErrorResponse("Invalid assignee id", 400);
        }
        const assignee = await User.findById(assignedTo).select("_id");
        if (!assignee) {
          return createErrorResponse("Assigned user not found", 404);
        }
        inquiry.assignedTo = assignee._id;
      }
    }

    if (read !== undefined) {
      inquiry.readAt = read ? new Date() : null;
    } else if (!inquiry.readAt) {
      // Any triage action means a person has seen it.
      inquiry.readAt = new Date();
    }

    await inquiry.save();

    const fresh = await populated(ContactInquiry.findById(inquiry._id)).lean();

    return createSuccessResponse(
      { ...(fresh as any), id: String((fresh as any)._id) },
      "Inquiry updated successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});

// ============================================================================
// DELETE /api/inquiries/[id] - Soft delete
// ============================================================================

export const DELETE = withAccessAndDB(INQUIRY_ACCESS)(async (
  user: AuthenticatedAccessUser,
  _request: NextRequest,
  context?: RouteContext,
) => {
  try {
    // Deleting hides a prospect's message from everyone; that stays with the
    // admin rather than every role that can triage the queue.
    if (!user.isAdmin) {
      return createErrorResponse("Forbidden", 403);
    }

    const id = await resolveId(context);
    if (!isValidObjectId(id)) {
      return createErrorResponse("Invalid inquiry id", 400);
    }

    const inquiry = await ContactInquiry.findById(id);
    if (!inquiry) {
      return createErrorResponse("Inquiry not found", 404);
    }

    inquiry.deletedAt = new Date();
    await inquiry.save();

    return createSuccessResponse(
      { id: String(inquiry._id) },
      "Inquiry deleted successfully",
    );
  } catch (error) {
    return handleApiError(error);
  }
});
