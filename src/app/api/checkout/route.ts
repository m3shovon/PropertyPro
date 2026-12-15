/**
 * PropertyPro - Public Rental Checkout Endpoint
 *
 * The only unauthenticated write in the leasing flow, and the one that can also
 * create an account. Everything a visitor can influence is validated and
 * bounded here or in the service behind it; everything that decides an outcome
 * — status, pricing, fees, the applicant id — is set server-side and is not
 * accepted from the payload.
 *
 * Signed-in and anonymous applicants both post here. Which one it is comes from
 * the session, never from the body.
 */

import { NextRequest, NextResponse, after } from "next/server";
import {
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  withDatabase,
} from "@/lib/api-utils";
import { auth } from "@/lib/auth";
import { withRateLimit, rateLimitConfigs } from "@/lib/rate-limit";
import { rentalApplicationSchema, validateSchema } from "@/lib/validations";
import {
  RentalApplicationError,
  submitRentalApplication,
} from "@/lib/services/rental-application.service";

export const dynamic = "force-dynamic";

const handler = withDatabase(async (request: NextRequest) => {
  try {
    const body = await parseRequestBody(request);
    if (!body.success) {
      return createErrorResponse(body.error ?? "Invalid request body", 400);
    }

    const validation = validateSchema(rentalApplicationSchema, body.data);
    if (!validation.success) {
      return createErrorResponse(validation.errors.join(", "), 400);
    }

    const { company, ...input } = validation.data;

    // A filled honeypot is a bot. It gets the shape a person gets — telling a
    // scraper it was detected only teaches it to adapt — but nothing is stored
    // and no account is created.
    if (company) {
      return createSuccessResponse(
        {
          referenceNumber: null,
          applicationId: null,
          accountCreated: false,
          email: null,
        },
        "Application received"
      );
    }

    const session = await auth();
    const signedIn = Boolean(session?.user?.isActive);

    // The two must agree. A body claiming "existing" with no session would fall
    // through to the service's own 401; a body claiming "new" while signed in
    // is a stale tab that would silently register a second account for someone
    // who already has one, so it is refused rather than guessed at.
    if (input.account.mode === "existing" && !signedIn) {
      return createErrorResponse(
        "Your session has expired. Please sign in again to continue.",
        401
      );
    }
    if (input.account.mode === "new" && signedIn) {
      return createErrorResponse(
        "You're already signed in. Reload the page to apply with your account.",
        409
      );
    }

    const forwardedFor = request.headers.get("x-forwarded-for");
    const result = await submitRentalApplication(
      input,
      { userId: signedIn ? session!.user.id : undefined },
      {
        ipAddress:
          forwardedFor?.split(",")[0]?.trim() ||
          request.headers.get("x-real-ip") ||
          undefined,
        userAgent: request.headers.get("user-agent") || undefined,
      }
    );

    // The application is saved; the emails are not what makes it real. Running
    // the fan-out after the response is flushed keeps the confirmation instant
    // instead of holding the applicant behind an SMTP handshake.
    after(result.notify);

    return createSuccessResponse(
      {
        referenceNumber: result.referenceNumber,
        applicationId: result.application._id.toString(),
        accountCreated: result.accountCreated,
        email: result.email,
      },
      "Application received"
    );
  } catch (error) {
    // Anything the applicant is meant to read carries its own status and code.
    // Shaped by hand rather than through createErrorResponse so `code` can ride
    // along: several distinct outcomes answer 409, and the client offers a
    // sign-in link for one of them and a different home for another.
    if (error instanceof RentalApplicationError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return handleApiError(error);
  }
});

export const POST = withRateLimit(rateLimitConfigs.checkoutApply, handler);
