/**
 * PropertyPro - Tenant Invitation API
 * Send an email invitation so a tenant sets their own password. The account is
 * created only when they accept the invite at /auth/setup-password.
 */

import { NextRequest } from "next/server";
import { User } from "@/models";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  parseRequestBody,
  withPermissionAndDB,
} from "@/lib/api-utils";
import { createTenantInvitation } from "@/lib/invitation-utils";
import { emailService } from "@/lib/email-service";
import { isValidPhoneNumber, normalizePhoneNumber } from "@/lib/utils";
import { z } from "zod";

const inviteSchema = z.object({
  email: z.string().email("A valid email is required"),
  firstName: z.string().trim().min(1, "First name is required").max(50),
  lastName: z.string().trim().min(1, "Last name is required").max(50),
  phone: z.string().optional(),
});

// ============================================================================
// POST /api/tenants/invite - Send a tenant invitation email
// ============================================================================
export const POST = withPermissionAndDB("tenant_create")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      const { success, data: body, error } = await parseRequestBody(request);
      if (!success) {
        return createErrorResponse(error!, 400);
      }

      const validation = inviteSchema.safeParse(body);
      if (!validation.success) {
        return createErrorResponse(
          validation.error.errors.map((e) => e.message).join(", "),
          400
        );
      }

      const { email, firstName, lastName, phone } = validation.data;
      const normalizedEmail = email.toLowerCase().trim();

      if (phone && !isValidPhoneNumber(phone)) {
        return createErrorResponse("Invalid phone number format", 400);
      }

      // No account may already exist for this email.
      const existing = await User.findOne({ email: normalizedEmail }).select(
        "_id"
      );
      if (existing) {
        return createErrorResponse(
          "A user with this email already exists",
          409
        );
      }

      const tenantData = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone ? normalizePhoneNumber(phone.trim()) : undefined,
      };

      const result = await createTenantInvitation(
        normalizedEmail,
        tenantData,
        user.id
      );
      if (!result.success || !result.token) {
        return createErrorResponse(
          result.error || "Failed to create invitation",
          500
        );
      }

      // Send the invitation email. The token is already valid, so a failed send
      // is surfaced but not treated as a hard error (the admin can resend).
      const inviter = await User.findById(user.id).select("firstName lastName");
      const inviterName =
        inviter && (inviter.firstName || inviter.lastName)
          ? `${inviter.firstName ?? ""} ${inviter.lastName ?? ""}`.trim()
          : "your property manager";

      const emailSent = await emailService.sendTenantInvitation(
        normalizedEmail,
        `${tenantData.firstName} ${tenantData.lastName}`,
        result.token,
        inviterName
      );

      return createSuccessResponse(
        { invited: true, emailSent },
        emailSent
          ? "Invitation sent successfully"
          : "Invitation created, but the email could not be sent. You can resend it."
      );
    } catch (error) {
      return handleApiError(error);
    }
  }
);
