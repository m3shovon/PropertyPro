/**
 * PropertyPro - Public Contact Endpoint
 *
 * The only unauthenticated write in the inquiry flow. Everything a visitor
 * can influence is validated and bounded here; staff-only fields (status,
 * assignment, reference number) are set server-side and are not accepted
 * from the payload.
 */

import { NextRequest } from "next/server";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  withDatabase,
} from "@/lib/api-utils";
import { InquiryTopic } from "@/types";
import { withRateLimit, rateLimitConfigs } from "@/lib/rate-limit";
import { contactInquirySchema, validateSchema } from "@/lib/validations";
import { createContactInquiry } from "@/lib/services/contact-inquiry.service";

export const dynamic = "force-dynamic";

const handler = withDatabase(async (request: NextRequest) => {
  try {
    const body = await parseRequestBody(request);
    if (!body.success) {
      return createErrorResponse(body.error ?? "Invalid request body", 400);
    }

    const validation = validateSchema(contactInquirySchema, body.data);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

    const { company, topic, ...rest } = validation.data;
    const data = { ...rest, topic: topic ?? InquiryTopic.GENERAL };

    // A filled honeypot is a bot. It gets the same success shape a person
    // gets — telling a scraper it was detected only teaches it to adapt.
    if (company) {
      return createSuccessResponse(
        { referenceNumber: null },
        "Message received"
      );
    }

    const forwardedFor = request.headers.get("x-forwarded-for");
    const inquiry = await createContactInquiry(data, {
      ipAddress:
        forwardedFor?.split(",")[0]?.trim() ||
        request.headers.get("x-real-ip") ||
        undefined,
      userAgent: request.headers.get("user-agent") || undefined,
    });

    return createSuccessResponse(
      { referenceNumber: inquiry.referenceNumber },
      "Message received"
    );
  } catch (error) {
    return handleApiError(error);
  }
});

export const POST = withRateLimit(rateLimitConfigs.contactForm, handler);
