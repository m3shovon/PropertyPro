/**
 * PropertyPro - Email Service
 * Comprehensive email service for tenant invitations, notifications, and password resets
 */

import nodemailer from "nodemailer";
import { getAppBaseUrl } from "@/lib/utils/app-base-url";
import { IUser } from "@/types";
import { formatCurrency } from "@/lib/utils/formatting";
import { getEmailConfig } from "@/lib/services/email-config.service";
import {
  DEFAULT_BRAND_COLOR,
  resolveBrandIdentity,
} from "@/lib/utils/company-info-server";

// Email template interface
interface EmailTemplate {
  subject: string;
  html: string;
  text: string;
}

/**
 * Anything typed by a member of the public (contact-form names, messages) is
 * escaped before it reaches an HTML template — otherwise a submitted tag ends
 * up rendered in the staff member's mail client.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape, then keep the sender's line breaks in the HTML copy. */
function escapeHtmlBlock(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

// Email service class
export class EmailService {
  private appName: string;
  private appUrl: string;
  private brandColor: string;

  constructor() {
    // App-level branding used inside email templates.
    // Seeded from env; refreshed from admin display settings on each send
    // via refreshBrandName() so emails carry the tenant's business name/color.
    this.appName = process.env.APP_NAME || "PropertyPro";
    this.appUrl = getAppBaseUrl();
    this.brandColor = DEFAULT_BRAND_COLOR;
  }

  // Resolve the business name, brand color and portal URL from admin display
  // settings (DB-first), falling back to the APP_NAME env var / default color.
  // Call this at the start of every public send method so templates use
  // the configured branding rather than hardcoded product defaults.
  private async refreshBrandName(): Promise<void> {
    const brand = await resolveBrandIdentity();
    this.appName = brand.name;
    this.brandColor = brand.color;
    this.appUrl = brand.appUrl;
  }

  // Build a transporter from the active (DB-first, env-fallback) config.
  private async getTransport() {
    const config = await getEmailConfig();
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.auth,
    });
    return { transporter, config };
  }

  // Verify email service connection
  async verifyConnection(): Promise<boolean> {
    try {
      const { transporter } = await this.getTransport();
      await transporter.verify();
      return true;
    } catch (error) {
      console.error("Email service connection failed:", error);
      return false;
    }
  }

  // Send email with template
  private async sendEmail(
    to: string,
    template: EmailTemplate,
    attachments?: Array<{
      filename: string;
      content: Buffer | string;
      contentType?: string;
    }>,
    /** Overrides the configured reply-to for one send. */
    replyTo?: string
  ): Promise<boolean> {
    try {
      const { transporter, config } = await this.getTransport();

      const resolvedReplyTo = replyTo || config.replyTo;

      const mailOptions = {
        from: `${config.fromName || this.appName} <${config.fromEmail}>`,
        to,
        subject: template.subject,
        html: template.html,
        text: template.text,
        attachments,
        ...(resolvedReplyTo ? { replyTo: resolvedReplyTo } : {}),
      };

      const result = await transporter.sendMail(mailOptions);

      return true;
    } catch (error: any) {
      console.error("Failed to send email:", error);

      // Provide specific guidance for Gmail authentication errors
      if (error.code === "EAUTH" && error.responseCode === 535) {
        console.error(`
🚨 Gmail Authentication Error - Please check:
1. Enable 2-Factor Authentication on your Gmail account
2. Generate an App Password (not your regular Gmail password)
3. Use the App Password in EMAIL_SERVER_PASSWORD
4. Ensure EMAIL_SERVER_USER is your full Gmail address

Current config:
- User: ${process.env.EMAIL_SERVER_USER}
- Host: ${process.env.EMAIL_SERVER_HOST}
- Port: ${process.env.EMAIL_SERVER_PORT}

📖 Guide: https://support.google.com/accounts/answer/185833
        `);
      }

      throw error; // Re-throw to let the API handle the error response
    }
  }

  // Generate base email template
  private generateBaseTemplate(
    title: string,
    content: string,
    actionButton?: {
      text: string;
      url: string;
    }
  ): EmailTemplate {
    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
            line-height: 1.6;
            color: #333;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
            background-color: #f8f9fa;
          }
          .container {
            background-color: #ffffff;
            border-radius: 8px;
            padding: 40px;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
          }
          .header {
            text-align: center;
            margin-bottom: 30px;
          }
          .logo {
            font-size: 24px;
            font-weight: bold;
            color: ${this.brandColor};
            margin-bottom: 10px;
          }
          .title {
            font-size: 20px;
            font-weight: 600;
            color: #1f2937;
            margin-bottom: 20px;
          }
          .content {
            margin-bottom: 30px;
            color: #4b5563;
          }
          .button {
            display: inline-block;
            background-color: ${this.brandColor};
            color: #ffffff !important;
            padding: 12px 24px;
            text-decoration: none;
            border-radius: 6px;
            font-weight: 500;
            margin: 20px 0;
          }
          .button:hover {
            opacity: 0.9;
          }
          .footer {
            margin-top: 40px;
            padding-top: 20px;
            border-top: 1px solid #e5e7eb;
            text-align: center;
            color: #6b7280;
            font-size: 14px;
          }
          .security-notice {
            background-color: #fef3c7;
            border: 1px solid #f59e0b;
            border-radius: 6px;
            padding: 16px;
            margin: 20px 0;
            color: #92400e;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="logo">${this.appName}</div>
            <h1 class="title">${title}</h1>
          </div>
          
          <div class="content">
            ${content}
          </div>
          
          ${
            actionButton
              ? `
            <div style="text-align: center;">
              <a href="${actionButton.url}" class="button" style="display: inline-block; background-color: ${this.brandColor}; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 500; margin: 20px 0;">${actionButton.text}</a>
            </div>
          `
              : ""
          }
          
          <div class="footer">
            <p>This email was sent from ${
              this.appName
            } Property Management System.</p>
            <p>If you have any questions, please contact our support team.</p>
            <p>&copy; ${new Date().getFullYear()} ${
      this.appName
    }. All rights reserved.</p>
          </div>
        </div>
      </body>
      </html>
    `;

    // Generate plain text version
    const text = `
${this.appName}

${title}

${content
  .replace(/<[^>]*>/g, "")
  .replace(/\s+/g, " ")
  .trim()}

${actionButton ? `${actionButton.text}: ${actionButton.url}` : ""}

---
This email was sent from ${this.appName} Property Management System.
If you have any questions, please contact our support team.
© ${new Date().getFullYear()} ${this.appName}. All rights reserved.
    `.trim();

    return {
      subject: title,
      html,
      text,
    };
  }

  // Send tenant invitation email
  async sendTenantInvitation(
    tenantEmail: string,
    tenantName: string,
    invitationToken: string,
    invitedBy: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const invitationUrl = `${this.appUrl}/auth/setup-password?token=${invitationToken}`;

    const content = `
      <p>Hello <strong>${tenantName}</strong>,</p>

      <p>You have been invited to join ${this.appName} as a tenant by <strong>${invitedBy}</strong>.</p>

      <p>To complete your account setup and access your tenant portal, please click the button below to set up your password:</p>

      <div class="security-notice">
        <strong>Security Notice:</strong> This invitation link will expire in 24 hours for your security.
        If you don't complete the setup within this time, please contact your property manager for a new invitation.
      </div>

      <p>Once you've set up your password, you'll be able to:</p>
      <ul>
        <li>Access your tenant dashboard</li>
        <li>View lease information and documents</li>
        <li>Submit maintenance requests</li>
        <li>Make rent payments online</li>
        <li>Communicate with your property manager</li>
      </ul>

      <p>If you have any questions or need assistance, please don't hesitate to contact our support team.</p>

      <p>Welcome to ${this.appName}!</p>
    `;

    const template = this.generateBaseTemplate(
      `Welcome to ${this.appName} - Complete Your Account Setup`,
      content,
      {
        text: "Set Up My Password",
        url: invitationUrl,
      }
    );

    return this.sendEmail(tenantEmail, template);
  }

  // Send password reset email
  async sendPasswordReset(
    userEmail: string,
    userName: string,
    resetToken: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const resetUrl = `${this.appUrl}/auth/reset-password?token=${resetToken}`;

    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <p>We received a request to reset your password for your ${this.appName} account.</p>

      <p>If you requested this password reset, please click the button below to create a new password:</p>

      <div class="security-notice">
        <strong>Security Notice:</strong> This password reset link will expire in 1 hour for your security.
        If you don't reset your password within this time, you'll need to request a new reset link.
      </div>

      <p><strong>If you didn't request this password reset:</strong></p>
      <ul>
        <li>You can safely ignore this email</li>
        <li>Your password will remain unchanged</li>
        <li>Consider changing your password if you suspect unauthorized access</li>
      </ul>

      <p>For security reasons, we recommend using a strong password that includes:</p>
      <ul>
        <li>At least 8 characters</li>
        <li>A mix of uppercase and lowercase letters</li>
        <li>Numbers and special characters</li>
      </ul>
    `;

    const template = this.generateBaseTemplate(
      `Reset Your ${this.appName} Password`,
      content,
      {
        text: "Reset My Password",
        url: resetUrl,
      }
    );

    return this.sendEmail(userEmail, template);
  }

  // Send email change verification to the new address
  async sendEmailChangeVerification(
    newEmail: string,
    userName: string,
    token: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const confirmUrl = `${this.appUrl}/auth/confirm-email-change?token=${token}`;

    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <p>We received a request to change the email address on your ${this.appName} account to <strong>${newEmail}</strong>.</p>

      <p>To confirm this change, please click the button below:</p>

      <div class="security-notice">
        <strong>Security Notice:</strong> This confirmation link will expire in 1 hour.
        Your account email will not change until you confirm it here.
      </div>

      <p><strong>If you didn't request this change:</strong></p>
      <ul>
        <li>You can safely ignore this email</li>
        <li>Your account email will remain unchanged</li>
        <li>Consider changing your password if you suspect unauthorized access</li>
      </ul>
    `;

    const template = this.generateBaseTemplate(
      "Confirm Your New Email Address",
      content,
      {
        text: "Confirm Email Change",
        url: confirmUrl,
      }
    );

    return this.sendEmail(newEmail, template);
  }

  // Send an email-verification link to the user's current address
  async sendEmailVerification(
    userEmail: string,
    userName: string,
    token: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const verifyUrl = `${this.appUrl}/auth/verify-email?token=${token}`;

    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <p>Please confirm that <strong>${userEmail}</strong> is your email address for your ${this.appName} account.</p>

      <p>To verify your email, please click the button below:</p>

      <div class="security-notice">
        <strong>Security Notice:</strong> This verification link will expire in 24 hours.
        Verifying your email helps keep your account secure and ensures you receive important notifications.
      </div>

      <p><strong>If you didn't request this:</strong></p>
      <ul>
        <li>You can safely ignore this email</li>
        <li>Your account will remain unchanged</li>
      </ul>
    `;

    const template = this.generateBaseTemplate(
      "Verify Your Email Address",
      content,
      {
        text: "Verify My Email",
        url: verifyUrl,
      }
    );

    return this.sendEmail(userEmail, template);
  }

  // Send account activation confirmation
  async sendAccountActivated(
    userEmail: string,
    userName: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const loginUrl = `${this.appUrl}/auth/signin`;

    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <p>Great news! Your ${this.appName} account has been successfully activated.</p>

      <p>You can now log in to your tenant portal and access all available features:</p>

      <ul>
        <li><strong>Dashboard:</strong> View your account overview and important notifications</li>
        <li><strong>Lease Management:</strong> Access your lease documents and information</li>
        <li><strong>Maintenance Requests:</strong> Submit and track maintenance requests</li>
        <li><strong>Payment Portal:</strong> Make rent payments and view payment history</li>
        <li><strong>Communication:</strong> Message your property manager directly</li>
        <li><strong>Profile Settings:</strong> Update your contact information and preferences</li>
      </ul>

      <p>If you have any questions about using the platform or need assistance, our support team is here to help.</p>

      <p>Welcome to ${this.appName}!</p>
    `;

    const template = this.generateBaseTemplate(
      `Your ${this.appName} Account is Ready!`,
      content,
      {
        text: "Access My Portal",
        url: loginUrl,
      }
    );

    return this.sendEmail(userEmail, template);
  }

  // Send general notification email
  async sendNotification(
    userEmail: string,
    userName: string,
    subject: string,
    message: string,
    actionButton?: {
      text: string;
      url: string;
    }
  ): Promise<boolean> {
    await this.refreshBrandName();
    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <div style="margin: 20px 0;">
        ${message.replace(/\n/g, "<br>")}
      </div>
    `;

    const template = this.generateBaseTemplate(subject, content, actionButton);
    return this.sendEmail(userEmail, template);
  }

  // Send email with custom template and attachments (public method)
  async sendEmailWithAttachments(
    to: string,
    template: EmailTemplate,
    attachments?: Array<{
      filename: string;
      content: Buffer | string;
      contentType?: string;
    }>
  ): Promise<boolean> {
    await this.refreshBrandName();
    return this.sendEmail(to, template, attachments);
  }

  // ============================================================================
  // CALENDAR EVENT EMAIL METHODS
  // ============================================================================

  // Send event invitation email
  async sendEventInvitation(
    attendeeEmail: string,
    attendeeName: string,
    event: {
      title: string;
      description?: string;
      startDate: Date;
      endDate?: Date;
      location?: string;
      organizer: string;
      type: string;
      allDay?: boolean;
    },
    invitationToken?: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const eventDate = event.startDate.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const eventTime = event.allDay
      ? "All day"
      : `${event.startDate.toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        })}${
          event.endDate
            ? ` - ${event.endDate.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
              })}`
            : ""
        }`;

    const rsvpUrl = invitationToken
      ? `${this.appUrl}/calendar/rsvp?token=${invitationToken}`
      : null;

    const content = `
      <p>Hello <strong>${attendeeName}</strong>,</p>

      <p>You have been invited to the following event:</p>

      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1e293b; font-size: 18px;">${
          event.title
        }</h3>

        <div style="margin-bottom: 10px;">
          <strong>📅 Date:</strong> ${eventDate}
        </div>

        <div style="margin-bottom: 10px;">
          <strong>🕐 Time:</strong> ${eventTime}
        </div>

        ${
          event.location
            ? `
        <div style="margin-bottom: 10px;">
          <strong>📍 Location:</strong> ${event.location}
        </div>
        `
            : ""
        }

        <div style="margin-bottom: 10px;">
          <strong>👤 Organizer:</strong> ${event.organizer}
        </div>

        <div style="margin-bottom: 10px;">
          <strong>📋 Type:</strong> ${event.type.replace(/_/g, " ")}
        </div>

        ${
          event.description
            ? `
        <div style="margin-top: 15px;">
          <strong>Description:</strong>
          <p style="margin: 5px 0 0 0; color: #64748b;">${event.description}</p>
        </div>
        `
            : ""
        }
      </div>

      ${
        rsvpUrl
          ? `
      <p>Please respond to this invitation:</p>
      <div style="text-align: center; margin: 30px 0;">
        <a href="${rsvpUrl}&response=accepted" style="display: inline-block; background: #10b981; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 0 5px;">Accept</a>
        <a href="${rsvpUrl}&response=declined" style="display: inline-block; background: #ef4444; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 0 5px;">Decline</a>
        <a href="${rsvpUrl}&response=tentative" style="display: inline-block; background: #f59e0b; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; margin: 0 5px;">Maybe</a>
      </div>
      `
          : ""
      }

      <p>If you have any questions about this event, please contact the organizer.</p>
    `;

    const template = this.generateBaseTemplate(
      `Event Invitation: ${event.title}`,
      content,
      rsvpUrl
        ? {
            text: "View Event Details",
            url: rsvpUrl,
          }
        : undefined
    );

    return this.sendEmail(attendeeEmail, template);
  }

  // Send event reminder email
  async sendEventReminder(
    attendeeEmail: string,
    attendeeName: string,
    event: {
      title: string;
      description?: string;
      startDate: Date;
      endDate?: Date;
      location?: string;
      type: string;
      allDay?: boolean;
    },
    reminderType: "1_hour" | "1_day" | "1_week" = "1_hour"
  ): Promise<boolean> {
    await this.refreshBrandName();
    const eventDate = event.startDate.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const eventTime = event.allDay
      ? "All day"
      : event.startDate.toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });

    const reminderText = {
      "1_hour": "in 1 hour",
      "1_day": "tomorrow",
      "1_week": "in 1 week",
    }[reminderType];

    const content = `
      <p>Hello <strong>${attendeeName}</strong>,</p>

      <p>This is a reminder that you have an upcoming event <strong>${reminderText}</strong>:</p>

      <div style="background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #92400e; font-size: 18px;">⏰ ${
          event.title
        }</h3>

        <div style="margin-bottom: 10px;">
          <strong>📅 Date:</strong> ${eventDate}
        </div>

        <div style="margin-bottom: 10px;">
          <strong>🕐 Time:</strong> ${eventTime}
        </div>

        ${
          event.location
            ? `
        <div style="margin-bottom: 10px;">
          <strong>📍 Location:</strong> ${event.location}
        </div>
        `
            : ""
        }

        ${
          event.description
            ? `
        <div style="margin-top: 15px;">
          <strong>Description:</strong>
          <p style="margin: 5px 0 0 0; color: #92400e;">${event.description}</p>
        </div>
        `
            : ""
        }
      </div>

      <p>Please make sure you're prepared for this event. If you need to make any changes, please contact the organizer as soon as possible.</p>
    `;

    const template = this.generateBaseTemplate(
      `Reminder: ${event.title} ${reminderText}`,
      content
    );

    return this.sendEmail(attendeeEmail, template);
  }

  // Send event cancellation email
  async sendEventCancellation(
    attendeeEmail: string,
    attendeeName: string,
    event: {
      title: string;
      startDate: Date;
      location?: string;
      organizer: string;
      reason?: string;
    }
  ): Promise<boolean> {
    await this.refreshBrandName();
    const eventDate = event.startDate.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const content = `
      <p>Hello <strong>${attendeeName}</strong>,</p>

      <p>We regret to inform you that the following event has been <strong>cancelled</strong>:</p>

      <div style="background: #fef2f2; border: 1px solid #ef4444; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #dc2626; font-size: 18px;">❌ ${
          event.title
        }</h3>

        <div style="margin-bottom: 10px;">
          <strong>📅 Original Date:</strong> ${eventDate}
        </div>

        ${
          event.location
            ? `
        <div style="margin-bottom: 10px;">
          <strong>📍 Location:</strong> ${event.location}
        </div>
        `
            : ""
        }

        <div style="margin-bottom: 10px;">
          <strong>👤 Organizer:</strong> ${event.organizer}
        </div>

        ${
          event.reason
            ? `
        <div style="margin-top: 15px;">
          <strong>Reason for cancellation:</strong>
          <p style="margin: 5px 0 0 0; color: #dc2626;">${event.reason}</p>
        </div>
        `
            : ""
        }
      </div>

      <p>We apologize for any inconvenience this may cause. If you have any questions, please contact the organizer.</p>
    `;

    const template = this.generateBaseTemplate(
      `Event Cancelled: ${event.title}`,
      content
    );

    return this.sendEmail(attendeeEmail, template);
  }

  // Send event update email
  async sendEventUpdate(
    attendeeEmail: string,
    attendeeName: string,
    event: {
      title: string;
      startDate: Date;
      endDate?: Date;
      location?: string;
      organizer: string;
      allDay?: boolean;
    },
    changes: string[]
  ): Promise<boolean> {
    await this.refreshBrandName();
    const eventDate = event.startDate.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const eventTime = event.allDay
      ? "All day"
      : event.startDate.toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
        });

    const content = `
      <p>Hello <strong>${attendeeName}</strong>,</p>

      <p>The following event has been <strong>updated</strong>:</p>

      <div style="background: #f0f9ff; border: 1px solid #0ea5e9; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #0369a1; font-size: 18px;">📝 ${
          event.title
        }</h3>

        <div style="margin-bottom: 10px;">
          <strong>📅 Date:</strong> ${eventDate}
        </div>

        <div style="margin-bottom: 10px;">
          <strong>🕐 Time:</strong> ${eventTime}
        </div>

        ${
          event.location
            ? `
        <div style="margin-bottom: 10px;">
          <strong>📍 Location:</strong> ${event.location}
        </div>
        `
            : ""
        }

        <div style="margin-top: 15px;">
          <strong>Changes made:</strong>
          <ul style="margin: 5px 0 0 20px; color: #0369a1;">
            ${changes.map((change) => `<li>${change}</li>`).join("")}
          </ul>
        </div>
      </div>

      <p>Please update your calendar accordingly. If you have any questions about these changes, please contact the organizer.</p>
    `;

    const template = this.generateBaseTemplate(
      `Event Updated: ${event.title}`,
      content
    );

    return this.sendEmail(attendeeEmail, template);
  }

  // Send RSVP confirmation email
  async sendRSVPConfirmation(
    attendeeEmail: string,
    attendeeName: string,
    event: {
      title: string;
      startDate: Date;
      location?: string;
    },
    response: "accepted" | "declined" | "tentative"
  ): Promise<boolean> {
    await this.refreshBrandName();
    const responseText = {
      accepted: "accepted",
      declined: "declined",
      tentative: "tentatively accepted",
    }[response];

    const responseColor = {
      accepted: "#10b981",
      declined: "#ef4444",
      tentative: "#f59e0b",
    }[response];

    const content = `
      <p>Hello <strong>${attendeeName}</strong>,</p>

      <p>Thank you for your response. You have <strong style="color: ${responseColor};">${responseText}</strong> the invitation to:</p>

      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1e293b; font-size: 18px;">${
          event.title
        }</h3>

        <div style="margin-bottom: 10px;">
          <strong>📅 Date:</strong> ${event.startDate.toLocaleDateString(
            "en-US",
            {
              weekday: "long",
              year: "numeric",
              month: "long",
              day: "numeric",
            }
          )}
        </div>

        ${
          event.location
            ? `
        <div style="margin-bottom: 10px;">
          <strong>📍 Location:</strong> ${event.location}
        </div>
        `
            : ""
        }
      </div>

      ${
        response === "accepted"
          ? `
      <p>We look forward to seeing you at the event!</p>
      `
          : response === "declined"
          ? `
      <p>We're sorry you won't be able to attend. If your plans change, please let the organizer know.</p>
      `
          : `
      <p>Please confirm your attendance as soon as possible.</p>
      `
      }
    `;

    const template = this.generateBaseTemplate(
      `RSVP Confirmation: ${event.title}`,
      content
    );

    return this.sendEmail(attendeeEmail, template);
  }

  // Send payment reminder email
  async sendPaymentReminder(
    tenantEmail: string,
    tenantName: string,
    propertyName: string,
    rentAmount: number,
    dueDate: Date,
    daysOverdue: number = 0
  ): Promise<boolean> {
    await this.refreshBrandName();
    const paymentUrl = `${this.appUrl}/dashboard/payments/pay-rent`;
    const isOverdue = daysOverdue > 0;

    const content = `
      <p>Hello <strong>${tenantName}</strong>,</p>

      ${
        isOverdue
          ? `<div style="background-color: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; padding: 16px; margin: 20px 0; color: #dc2626;">
             <strong>⚠️ Overdue Payment Notice</strong><br>
             Your rent payment is ${daysOverdue} day${
              daysOverdue > 1 ? "s" : ""
            } overdue.
           </div>`
          : `<p>This is a friendly reminder that your rent payment is due soon.</p>`
      }

      <div style="background-color: #f3f4f6; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 10px 0; color: #1f2937;">Payment Details</h3>
        <p style="margin: 5px 0;"><strong>Property:</strong> ${propertyName}</p>
        <p style="margin: 5px 0;"><strong>Amount Due:</strong> ${formatCurrency(
          rentAmount
        )}</p>
        <p style="margin: 5px 0;"><strong>Due Date:</strong> ${dueDate.toLocaleDateString()}</p>
        ${
          isOverdue
            ? `<p style="margin: 5px 0; color: #dc2626;"><strong>Days Overdue:</strong> ${daysOverdue}</p>`
            : ""
        }
      </div>

      <p>You can make your payment securely through your tenant portal using the button below.</p>

      ${
        isOverdue
          ? `<p style="color: #dc2626;"><strong>Important:</strong> Please make your payment as soon as possible to avoid any late fees or further action.</p>`
          : `<p>Thank you for being a valued tenant!</p>`
      }
    `;

    const template = this.generateBaseTemplate(
      isOverdue
        ? "Overdue Rent Payment - Action Required"
        : "Rent Payment Reminder",
      content,
      {
        text: "Pay Rent Now",
        url: paymentUrl,
      }
    );

    return this.sendEmail(tenantEmail, template);
  }

  /**
   * Send ONE consolidated payment notice covering every outstanding item.
   *
   * sendPaymentReminder() above addresses a single charge, so a tenant with
   * three unpaid invoices received three near-identical emails on the same
   * morning. Property-management platforms send a statement instead: one
   * message, every item, one total. The automated dispatcher uses this;
   * sendPaymentReminder stays for single-charge and manual paths.
   */
  async sendPaymentNotice(params: {
    tenantEmail: string;
    tenantName: string;
    isOverdue: boolean;
    items: Array<{
      invoiceNumber: string;
      propertyName?: string;
      amountDue: number;
      dueDate: Date;
      daysOverdue: number;
    }>;
    currencyCode?: string;
  }): Promise<boolean> {
    const { tenantEmail, tenantName, isOverdue, items, currencyCode } = params;
    if (items.length === 0) return false;

    await this.refreshBrandName();
    const paymentUrl = `${this.appUrl}/dashboard/payments/pay-rent`;
    const totalDue = items.reduce((sum, item) => sum + item.amountDue, 0);
    const maxDaysOverdue = items.reduce(
      (max, item) => Math.max(max, item.daysOverdue),
      0
    );

    const rows = items
      .map(
        (item) => `
        <tr>
          <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb;">
            <strong>${item.invoiceNumber}</strong>
            ${
              item.propertyName
                ? `<br><span style="color: #6b7280; font-size: 12px;">${item.propertyName}</span>`
                : ""
            }
          </td>
          <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; white-space: nowrap;">
            ${item.dueDate.toLocaleDateString()}
            ${
              item.daysOverdue > 0
                ? `<br><span style="color: #dc2626; font-size: 12px;">${
                    item.daysOverdue
                  } day${item.daysOverdue > 1 ? "s" : ""} overdue</span>`
                : ""
            }
          </td>
          <td style="padding: 10px 8px; border-bottom: 1px solid #e5e7eb; text-align: right; white-space: nowrap;">
            ${formatCurrency(item.amountDue, currencyCode)}
          </td>
        </tr>`
      )
      .join("");

    const content = `
      <p>Hello <strong>${tenantName}</strong>,</p>

      ${
        isOverdue
          ? `<div style="background-color: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; padding: 16px; margin: 20px 0; color: #dc2626;">
             <strong>⚠️ Overdue Payment Notice</strong><br>
             You have ${items.length} outstanding item${
               items.length > 1 ? "s" : ""
             }, the oldest ${maxDaysOverdue} day${
               maxDaysOverdue === 1 ? "" : "s"
             } past due.
           </div>`
          : `<p>This is a reminder about ${
              items.length > 1 ? "payments" : "a payment"
            } coming due on your account.</p>`
      }

      <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 14px;">
        <thead>
          <tr style="background-color: #f3f4f6;">
            <th style="padding: 10px 8px; text-align: left; color: #374151;">Invoice</th>
            <th style="padding: 10px 8px; text-align: left; color: #374151;">Due</th>
            <th style="padding: 10px 8px; text-align: right; color: #374151;">Amount</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <td colspan="2" style="padding: 12px 8px; text-align: right;"><strong>Total due</strong></td>
            <td style="padding: 12px 8px; text-align: right;"><strong>${formatCurrency(
              totalDue,
              currencyCode
            )}</strong></td>
          </tr>
        </tfoot>
      </table>

      <p>You can review each invoice and pay securely through your tenant portal.</p>

      ${
        isOverdue
          ? `<p style="color: #dc2626;"><strong>Important:</strong> Please settle the balance as soon as possible to avoid further late fees.</p>`
          : `<p>Thank you for being a valued tenant!</p>`
      }
    `;

    const template = this.generateBaseTemplate(
      isOverdue
        ? "Overdue Payment Notice - Action Required"
        : "Upcoming Payment Reminder",
      content,
      { text: "View & Pay", url: paymentUrl }
    );

    return this.sendEmail(tenantEmail, template);
  }

  // Send lease expiry reminder
  async sendLeaseExpiryReminder(
    tenantEmail: string,
    tenantName: string,
    propertyName: string,
    expiryDate: Date,
    daysUntilExpiry: number
  ): Promise<boolean> {
    await this.refreshBrandName();
    const renewalUrl = `${this.appUrl}/dashboard/leases/my-lease`;

    const content = `
      <p>Hello <strong>${tenantName}</strong>,</p>

      <p>We wanted to remind you that your lease for <strong>${propertyName}</strong> is approaching its expiration date.</p>

      <div style="background-color: ${
        daysUntilExpiry <= 30 ? "#fef3c7" : "#f0f9ff"
      }; border: 1px solid ${
      daysUntilExpiry <= 30 ? "#f59e0b" : "#0ea5e9"
    }; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 10px 0; color: #1f2937;">Lease Information</h3>
        <p style="margin: 5px 0;"><strong>Property:</strong> ${propertyName}</p>
        <p style="margin: 5px 0;"><strong>Lease Expires:</strong> ${expiryDate.toLocaleDateString()}</p>
        <p style="margin: 5px 0;"><strong>Days Remaining:</strong> ${daysUntilExpiry}</p>
      </div>

      ${
        daysUntilExpiry <= 30
          ? `<p style="color: #92400e;"><strong>Action Required:</strong> Your lease expires in ${daysUntilExpiry} days. Please contact your property manager to discuss renewal options.</p>`
          : `<p>Please start considering your renewal options and contact your property manager if you have any questions.</p>`
      }

      <p>To review your current lease details or contact your property manager, please visit your tenant portal.</p>
    `;

    const template = this.generateBaseTemplate(
      `Lease Expiry Reminder - ${daysUntilExpiry} Days Remaining`,
      content,
      {
        text: "View Lease Details",
        url: renewalUrl,
      }
    );

    return this.sendEmail(tenantEmail, template);
  }

  // Send lease expiry reminder to landlord (property owner/manager)
  async sendLeaseExpiryReminderToLandlord(
    landlordEmail: string,
    landlordName: string,
    propertyName: string,
    tenantName: string,
    expiryDate: Date,
    daysUntilExpiry: number,
    leaseId?: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const leaseUrl = leaseId
      ? `${this.appUrl}/dashboard/leases/${leaseId}`
      : `${this.appUrl}/dashboard/leases`;

    const content = `
      <p>Hello <strong>${landlordName}</strong>,</p>

      <p>This is an automated reminder that a lease agreement for one of your properties is approaching its expiration date.</p>

      <div style="background-color: ${
        daysUntilExpiry <= 30 ? "#fef3c7" : "#f0f9ff"
      }; border: 1px solid ${
      daysUntilExpiry <= 30 ? "#f59e0b" : "#0ea5e9"
    }; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 10px 0; color: #1f2937;">Lease Expiry Details</h3>
        <p style="margin: 5px 0;"><strong>Property:</strong> ${propertyName}</p>
        <p style="margin: 5px 0;"><strong>Tenant:</strong> ${tenantName}</p>
        <p style="margin: 5px 0;"><strong>Lease Expires:</strong> ${expiryDate.toLocaleDateString()}</p>
        <p style="margin: 5px 0;"><strong>Days Remaining:</strong> ${daysUntilExpiry}</p>
      </div>

      ${
        daysUntilExpiry <= 30
          ? `<div style="background-color: #fef2f2; border: 1px solid #fca5a5; border-radius: 6px; padding: 16px; margin: 20px 0; color: #dc2626;">
               <strong>⚠️ Action Required</strong><br>
               This lease expires in ${daysUntilExpiry} days. Please take the following actions:
               <ul style="margin: 10px 0; padding-left: 20px;">
                 <li>Contact the tenant to discuss renewal options</li>
                 <li>Prepare a new lease agreement if renewal is desired</li>
                 <li>Plan for property turnover if tenant is moving out</li>
                 <li>Schedule property inspection if needed</li>
               </ul>
             </div>`
          : `<p>You have sufficient time to plan ahead. Consider reaching out to the tenant to discuss their renewal intentions.</p>`
      }

      <p><strong>Recommended Actions:</strong></p>
      <ul style="line-height: 1.8;">
        <li>Review the current lease terms and tenant payment history</li>
        <li>Determine if you want to offer a lease renewal</li>
        <li>Consider any rent adjustments for the new term</li>
        <li>Communicate with the tenant about their plans</li>
        ${
          daysUntilExpiry <= 30
            ? "<li><strong>Act promptly to avoid vacancy periods</strong></li>"
            : ""
        }
      </ul>

      <p>Click the button below to view the full lease details and take action.</p>
    `;

    const template = this.generateBaseTemplate(
      `Lease Expiring Soon - ${propertyName} (${daysUntilExpiry} Days)`,
      content,
      {
        text: "View Lease Details",
        url: leaseUrl,
      }
    );

    return this.sendEmail(landlordEmail, template);
  }

  // Send maintenance update notification
  async sendMaintenanceUpdate(
    userEmail: string,
    userName: string,
    requestId: string,
    propertyName: string,
    status: string,
    description: string,
    notes?: string
  ): Promise<boolean> {
    await this.refreshBrandName();
    const maintenanceUrl = `${this.appUrl}/dashboard/maintenance/${requestId}`;

    const statusColors = {
      submitted: "#3b82f6",
      in_progress: "#f59e0b",
      completed: "#10b981",
      cancelled: "#ef4444",
    };

    const statusColor =
      statusColors[status as keyof typeof statusColors] || "#6b7280";

    const content = `
      <p>Hello <strong>${userName}</strong>,</p>

      <p>Your maintenance request has been updated.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1f2937;">Request Details</h3>
        <p style="margin: 5px 0;"><strong>Request ID:</strong> #${requestId}</p>
        <p style="margin: 5px 0;"><strong>Property:</strong> ${propertyName}</p>
        <p style="margin: 5px 0;"><strong>Description:</strong> ${description}</p>
        <p style="margin: 5px 0;">
          <strong>Status:</strong>
          <span style="background-color: ${statusColor}; color: white; padding: 4px 8px; border-radius: 4px; font-size: 12px; text-transform: uppercase;">
            ${status.replace("_", " ")}
          </span>
        </p>
        ${
          notes
            ? `<p style="margin: 15px 0 5px 0;"><strong>Notes:</strong> ${notes}</p>`
            : ""
        }
      </div>

      <p>You can view the full details and track the progress of your request using the button below.</p>
    `;

    const template = this.generateBaseTemplate(
      `Maintenance Request Update - #${requestId}`,
      content,
      {
        text: "View Request Details",
        url: maintenanceUrl,
      }
    );

    return this.sendEmail(userEmail, template);
  }

  // ============================================================================
  // CONTACT INQUIRY EMAIL METHODS
  // ============================================================================

  /**
   * Receipt for the person who used the public contact form. It quotes their
   * own message back so the reference number lands in a thread they recognise.
   */
  async sendContactInquiryAcknowledgement(params: {
    to: string;
    firstName: string;
    referenceNumber: string;
    topicLabel: string;
    message: string;
    propertyLabel?: string;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const content = `
      <p>Hello <strong>${escapeHtml(params.firstName)}</strong>,</p>

      <p>Thanks for getting in touch with ${escapeHtml(
        this.appName
      )} — your message is with our team and someone will reply by email shortly.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1f2937;">Your message</h3>
        <p style="margin: 5px 0;"><strong>Reference:</strong> ${escapeHtml(
          params.referenceNumber
        )}</p>
        <p style="margin: 5px 0;"><strong>Regarding:</strong> ${escapeHtml(
          params.topicLabel
        )}</p>
        ${
          params.propertyLabel
            ? `<p style="margin: 5px 0;"><strong>Property:</strong> ${escapeHtml(
                params.propertyLabel
              )}</p>`
            : ""
        }
        <p style="margin: 15px 0 5px 0; white-space: pre-line;">${escapeHtmlBlock(
          params.message
        )}</p>
      </div>

      <p>No action is needed from you — just reply to this email if you have anything to add.</p>
    `;

    const template = this.generateBaseTemplate(
      `We received your message — ${params.referenceNumber}`,
      content
    );

    return this.sendEmail(params.to, template);
  }

  /**
   * Staff-facing alert. Reply-to is the prospect, so hitting reply in a mail
   * client works even for someone who never opens the dashboard.
   */
  async sendContactInquiryAlert(params: {
    to: string;
    staffName: string;
    referenceNumber: string;
    inquiryId: string;
    senderName: string;
    senderEmail: string;
    senderPhone?: string;
    topicLabel: string;
    message: string;
    propertyLabel?: string;
  }): Promise<boolean> {
    await this.refreshBrandName();
    const inquiryUrl = `${this.appUrl}/dashboard/inquiries/${params.inquiryId}`;

    const content = `
      <p>Hello <strong>${escapeHtml(params.staffName)}</strong>,</p>

      <p>A new inquiry just arrived from the website contact form.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1f2937;">${escapeHtml(
          params.referenceNumber
        )}</h3>
        <p style="margin: 5px 0;"><strong>From:</strong> ${escapeHtml(
          params.senderName
        )} (${escapeHtml(params.senderEmail)})</p>
        ${
          params.senderPhone
            ? `<p style="margin: 5px 0;"><strong>Phone:</strong> ${escapeHtml(
                params.senderPhone
              )}</p>`
            : ""
        }
        <p style="margin: 5px 0;"><strong>Regarding:</strong> ${escapeHtml(
          params.topicLabel
        )}</p>
        ${
          params.propertyLabel
            ? `<p style="margin: 5px 0;"><strong>Property:</strong> ${escapeHtml(
                params.propertyLabel
              )}</p>`
            : ""
        }
        <p style="margin: 15px 0 5px 0; white-space: pre-line;">${escapeHtmlBlock(
          params.message
        )}</p>
      </div>
    `;

    const template = this.generateBaseTemplate(
      `New inquiry from ${params.senderName} — ${params.referenceNumber}`,
      content,
      {
        text: "Open Inquiry",
        url: inquiryUrl,
      }
    );

    return this.sendEmail(params.to, template, undefined, params.senderEmail);
  }

  /**
   * A staff reply, delivered to the prospect. The thread is quoted underneath
   * because the recipient has no portal to look the conversation up in.
   */
  async sendContactInquiryReply(params: {
    to: string;
    firstName: string;
    referenceNumber: string;
    replyMessage: string;
    originalMessage: string;
    staffName: string;
    staffEmail?: string;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const content = `
      <p>Hello <strong>${escapeHtml(params.firstName)}</strong>,</p>

      <div style="margin: 20px 0; white-space: pre-line;">${escapeHtmlBlock(
        params.replyMessage
      )}</div>

      <p style="margin: 20px 0 5px 0;">— ${escapeHtml(
        params.staffName
      )}, ${escapeHtml(this.appName)}</p>

      <div style="border-left: 3px solid #e5e7eb; padding: 4px 0 4px 16px; margin: 24px 0 0 0; color: #6b7280; font-size: 13px;">
        <p style="margin: 0 0 8px 0;"><strong>Your original message (${escapeHtml(
          params.referenceNumber
        )})</strong></p>
        <p style="margin: 0; white-space: pre-line;">${escapeHtmlBlock(
          params.originalMessage
        )}</p>
      </div>
    `;

    const template = this.generateBaseTemplate(
      `Re: your message — ${params.referenceNumber}`,
      content
    );

    return this.sendEmail(params.to, template, undefined, params.staffEmail);
  }

  /**
   * Applicant-facing acknowledgement for a public rental checkout.
   *
   * Says plainly that no money has changed hands and that sign-in is not open
   * yet: an applicant who has just typed a password would otherwise try to log
   * in, hit the pending-approval gate, and read it as a broken registration.
   */
  async sendRentalApplicationAcknowledgement(params: {
    to: string;
    firstName: string;
    referenceNumber: string;
    propertyLabel: string;
    unitLabel: string;
    moveInLabel: string;
    termLabel: string;
    dueAtSigning: string;
    accountCreated: boolean;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const content = `
      <p>Hello <strong>${escapeHtml(params.firstName)}</strong>,</p>

      <p>We've received your rental application for <strong>${escapeHtml(
        params.unitLabel
      )}</strong> at ${escapeHtml(
        params.propertyLabel
      )}. It's with our team now, and you'll hear back by email once it has been reviewed.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <h3 style="margin: 0 0 15px 0; color: #1f2937;">Your application</h3>
        <p style="margin: 5px 0;"><strong>Reference:</strong> ${escapeHtml(
          params.referenceNumber
        )}</p>
        <p style="margin: 5px 0;"><strong>Home:</strong> ${escapeHtml(
          params.unitLabel
        )} — ${escapeHtml(params.propertyLabel)}</p>
        <p style="margin: 5px 0;"><strong>Requested move-in:</strong> ${escapeHtml(
          params.moveInLabel
        )}</p>
        <p style="margin: 5px 0;"><strong>Lease term:</strong> ${escapeHtml(
          params.termLabel
        )}</p>
        <p style="margin: 5px 0;"><strong>Estimated due at signing:</strong> ${escapeHtml(
          params.dueAtSigning
        )}</p>
      </div>

      <p><strong>You have not been charged.</strong> Nothing is payable until a lease
      is offered and signed — the figure above is an estimate of what the move-in
      costs will be.</p>

      ${
        params.accountCreated
          ? `<p>We've set up an account for you with this email address. Sign-in opens as
             soon as your application is approved, and we'll email you when it does.</p>`
          : ""
      }
    `;

    const template = this.generateBaseTemplate(
      `Application received — ${params.referenceNumber}`,
      content
    );

    return this.sendEmail(params.to, template);
  }

  /**
   * Applicant-facing approval notice.
   *
   * The acknowledgement promises "you'll hear back by email once it has been
   * reviewed"; this and its declined counterpart are what make that true.
   *
   * Careful about what it commits to: an approval is not a lease, and the
   * lease that gets drafted is a draft nobody has sent yet. It says a lease is
   * coming only when one actually exists.
   */
  async sendRentalApplicationApproved(params: {
    to: string;
    firstName: string;
    referenceNumber: string;
    homeLabel: string;
    moveInLabel?: string | null;
    leaseDrafted: boolean;
    notes?: string;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const content = `
      <p>Hello <strong>${escapeHtml(params.firstName)}</strong>,</p>

      <p>Good news — your application for <strong>${escapeHtml(
        params.homeLabel
      )}</strong> has been <strong>approved</strong>.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <p style="margin: 5px 0;"><strong>Reference:</strong> ${escapeHtml(
          params.referenceNumber
        )}</p>
        <p style="margin: 5px 0;"><strong>Home:</strong> ${escapeHtml(
          params.homeLabel
        )}</p>
        ${
          params.moveInLabel
            ? `<p style="margin: 5px 0;"><strong>Requested move-in:</strong> ${escapeHtml(
                params.moveInLabel
              )}</p>`
            : ""
        }
      </div>

      ${
        params.leaseDrafted
          ? `<p>We're preparing your lease now. You'll get a separate email when it's
             ready for you to review and sign — nothing is owed until then.</p>`
          : `<p>Our team will be in touch shortly with the next steps. Nothing is
             owed until a lease has been offered and signed.</p>`
      }

      <p>You can sign in to your account to follow your application from here.</p>

      ${
        params.notes
          ? `<div style="border-left: 3px solid #e5e7eb; padding: 4px 0 4px 16px; margin: 24px 0 0 0; color: #6b7280; font-size: 13px;">
               <p style="margin: 0 0 8px 0;"><strong>A note from our team</strong></p>
               <p style="margin: 0; white-space: pre-line;">${escapeHtmlBlock(
                 params.notes
               )}</p>
             </div>`
          : ""
      }
    `;

    const template = this.generateBaseTemplate(
      `Your application was approved — ${params.referenceNumber}`,
      content
    );

    return this.sendEmail(params.to, template);
  }

  /**
   * Applicant-facing decline notice — for a reviewer's decision and for the
   * runners-up closed out when a home is let to someone else.
   *
   * Says nothing about why beyond the reviewer's own note. An automated message
   * guessing at a reason on a housing decision is not something to send.
   */
  async sendRentalApplicationDeclined(params: {
    to: string;
    firstName: string;
    referenceNumber: string;
    homeLabel: string;
    notes?: string;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const content = `
      <p>Hello <strong>${escapeHtml(params.firstName)}</strong>,</p>

      <p>Thank you for your interest in <strong>${escapeHtml(
        params.homeLabel
      )}</strong>. We're sorry to say we won't be moving forward with your
      application for this home.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <p style="margin: 5px 0;"><strong>Reference:</strong> ${escapeHtml(
          params.referenceNumber
        )}</p>
        <p style="margin: 5px 0;"><strong>Home:</strong> ${escapeHtml(
          params.homeLabel
        )}</p>
      </div>

      ${
        params.notes
          ? `<div style="border-left: 3px solid #e5e7eb; padding: 4px 0 4px 16px; margin: 0 0 24px 0; color: #6b7280; font-size: 13px;">
               <p style="margin: 0; white-space: pre-line;">${escapeHtmlBlock(
                 params.notes
               )}</p>
             </div>`
          : ""
      }

      <p><strong>You have not been charged.</strong> You're very welcome to apply
      for any of our other available homes.</p>
    `;

    const template = this.generateBaseTemplate(
      `About your application — ${params.referenceNumber}`,
      content
    );

    return this.sendEmail(params.to, template);
  }

  /**
   * Staff-facing alert for a new rental application. Reply-to is the applicant,
   * so a reply from a mail client reaches them without opening the dashboard.
   */
  async sendRentalApplicationAlert(params: {
    to: string;
    staffName: string;
    referenceNumber: string;
    applicationId: string;
    applicantName: string;
    applicantEmail: string;
    applicantPhone?: string;
    propertyLabel: string;
    unitLabel: string;
    moveInLabel: string;
    termLabel: string;
    occupantsLabel: string;
    monthlyRent: string;
    incomeSummary: string;
  }): Promise<boolean> {
    await this.refreshBrandName();

    const applicationUrl = `${
      process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
    }/dashboard/applications/${params.applicationId}`;

    const content = `
      <p>Hello <strong>${escapeHtml(params.staffName)}</strong>,</p>

      <p><strong>${escapeHtml(
        params.applicantName
      )}</strong> has applied for <strong>${escapeHtml(
        params.unitLabel
      )}</strong> at ${escapeHtml(params.propertyLabel)}.</p>

      <div style="background-color: #f9fafb; border-radius: 6px; padding: 20px; margin: 20px 0;">
        <p style="margin: 5px 0;"><strong>Reference:</strong> ${escapeHtml(
          params.referenceNumber
        )}</p>
        <p style="margin: 5px 0;"><strong>Applicant:</strong> ${escapeHtml(
          params.applicantName
        )} — ${escapeHtml(params.applicantEmail)}${
          params.applicantPhone ? ` — ${escapeHtml(params.applicantPhone)}` : ""
        }</p>
        <p style="margin: 5px 0;"><strong>Requested move-in:</strong> ${escapeHtml(
          params.moveInLabel
        )}</p>
        <p style="margin: 5px 0;"><strong>Lease term:</strong> ${escapeHtml(
          params.termLabel
        )}</p>
        <p style="margin: 5px 0;"><strong>Occupants:</strong> ${escapeHtml(
          params.occupantsLabel
        )}</p>
        <p style="margin: 5px 0;"><strong>Rent:</strong> ${escapeHtml(
          params.monthlyRent
        )} / month</p>
        <p style="margin: 5px 0;"><strong>Income:</strong> ${escapeHtml(
          params.incomeSummary
        )}</p>
      </div>
    `;

    const template = this.generateBaseTemplate(
      `New application from ${params.applicantName} — ${params.referenceNumber}`,
      content,
      {
        text: "Review Application",
        url: applicationUrl,
      }
    );

    return this.sendEmail(
      params.to,
      template,
      undefined,
      params.applicantEmail
    );
  }

  // Send test email to verify configuration
  async sendTestEmail(recipientEmail: string): Promise<boolean> {
    await this.refreshBrandName();
    const template: EmailTemplate = {
      subject: `${this.appName} - Email Service Test`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #333; text-align: center;">Email Service Test</h2>
          <div style="background-color: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
            <p style="margin: 0; color: #666;">
              This is a test email to verify that your ${
                this.appName
              } email service is working correctly.
            </p>
          </div>
          <div style="text-align: center; margin-top: 30px;">
            <p style="color: #28a745; font-weight: bold;">✅ Email service is working!</p>
          </div>
          <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
          <p style="color: #999; font-size: 12px; text-align: center;">
            This email was sent from ${
              this.appName
            } at ${new Date().toLocaleString()}
          </p>
        </div>
      `,
      text: `
        ${this.appName} - Email Service Test

        This is a test email to verify that your ${
          this.appName
        } email service is working correctly.

        ✅ Email service is working!

        This email was sent from ${
          this.appName
        } at ${new Date().toLocaleString()}
      `,
    };

    return this.sendEmail(recipientEmail, template);
  }
}

// Create singleton instance
export const emailService = new EmailService();
