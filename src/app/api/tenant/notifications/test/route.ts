/**
 * PropertyPro - Test Email Notification API
 * Sends test emails to verify notification settings
 */

import { NextRequest, NextResponse } from "next/server";
import { AuthenticatedAccessUser, withPermissionAndDB } from "@/lib/api-utils";
import { EmailService } from "@/lib/email-service";

// ============================================================================
// POST - Send test email notification
// ============================================================================

export const POST = withPermissionAndDB("profile_management")(
  async (user: AuthenticatedAccessUser, request: NextRequest) => {
    try {
      await request.json().catch(() => ({}));
      const emailAddress = user.email?.trim().toLowerCase();
      if (!emailAddress) {
        return NextResponse.json(
          { error: "Verified account email is required" },
          { status: 400 }
        );
      }

      // Delivery goes through EmailService.sendTestEmail, which renders the
      // shared base template with the business name/colour from Branding
      // settings. Nothing brand-specific is built here on purpose.
      const emailService = new EmailService();
      await emailService.sendTestEmail(emailAddress);

      return NextResponse.json({
        success: true,
        message: "Test email sent successfully",
        data: {
          emailAddress,
          sentAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Failed to send test email",
        },
        { status: 500 }
      );
    }
  }
);
