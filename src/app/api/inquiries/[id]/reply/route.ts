/**
 * PropertyPro - Contact Inquiry Reply API
 *
 * The sender has no account, so a reply is an outbound email plus a record of
 * what was sent. Both live in the service — this route only authorises and
 * validates.
 */

import { NextRequest } from "next/server";
import { ContactInquiry } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  isValidObjectId,
  parseRequestBody,
  withAccessAndDB,
} from "@/lib/api-utils";
import { inquiryReplySchema, validateSchema } from "@/lib/validations";
import {
  INQUIRY_ACCESS,
  replyToContactInquiry,
} from "@/lib/services/contact-inquiry.service";

export const dynamic = "force-dynamic";

// ============================================================================
// POST /api/inquiries/[id]/reply - Email a reply to the sender
// ============================================================================

export const POST = withAccessAndDB(INQUIRY_ACCESS)(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
  context?: { params: Promise<{ id: string }> },
) => {
  try {
    const params = await context?.params;
    const id = params?.id ?? "";

    if (!isValidObjectId(id)) {
      return createErrorResponse("Invalid inquiry id", 400);
    }

    const body = await parseRequestBody(request);
    if (!body.success) {
      return createErrorResponse(body.error ?? "Invalid request body", 400);
    }

    const validation = validateSchema(inquiryReplySchema, body.data);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

    const inquiry = await ContactInquiry.findById(id);
    if (!inquiry) {
      return createErrorResponse("Inquiry not found", 404);
    }

    const staffName =
      `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "Support";

    const { emailDelivered } = await replyToContactInquiry({
      inquiry,
      message: validation.data.message,
      staff: { id: user.id, name: staffName, email: user.email },
    });

    const fresh = await ContactInquiry.findById(inquiry._id)
      .populate("assignedTo", "firstName lastName email avatar")
      .populate("replies.userId", "firstName lastName email avatar")
      .lean();

    return createSuccessResponse(
      {
        ...(fresh as any),
        id: String((fresh as any)._id),
        emailDelivered,
      },
      emailDelivered
        ? "Reply sent successfully"
        : "Reply saved, but the email could not be delivered",
    );
  } catch (error) {
    return handleApiError(error);
  }
});
