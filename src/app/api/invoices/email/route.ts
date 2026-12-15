/**
 * PropertyPro - Invoice Email API Route
 * Send lease invoice PDFs via email
 */

import { NextRequest } from "next/server";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  createErrorResponse,
  handleApiError,
  withPermissionAndDB,
  parseRequestBody,
  isValidObjectId,
} from "@/lib/api-utils";
import mongoose from "mongoose";
import { EmailService } from "@/lib/email-service";
import { CommunicationLog, Invoice, Lease } from "@/models";
import { buildInvoiceEmailHtml } from "@/lib/templates/invoice-email-template";
import { generateInvoicePdfBuffer } from "@/lib/services/invoice-pdf.service";
import {
  getCompanyInfoServer,
  resolveBrandIdentity,
} from "@/lib/utils/company-info-server";
import { buildPrintableInvoiceFromLease } from "@/lib/invoice/invoice-builders";
import { formatCurrency } from "@/lib/utils/formatting";
import { getEmailConfig } from "@/lib/services/email-config.service";
import {
  createRateLimitResponse,
  rateLimit,
  rateLimitConfigs,
  userBasedKeyGenerator,
} from "@/lib/rate-limit";
import { resolveInvoiceEmailRequest } from "@/lib/invoice/invoice-email-request";

// ============================================================================
// POST /api/invoices/email - Send invoice PDF via email
// ============================================================================

export const POST = withPermissionAndDB("financial_management")(async (
  user: AuthenticatedAccessUser,
  request: NextRequest,
) => {
  try {
    const { success, data: body, error } = await parseRequestBody(request);
    if (!success) {
      return createErrorResponse(error!, 400);
    }

    const {
      leaseId,
      invoiceId,
      to: requestedRecipient,
      subject: requestedSubject,
      message: requestedMessage,
      invoiceNumber: requestedInvoiceNumber,
    } = body;

    if (!leaseId && !invoiceId) {
      return createErrorResponse(
        "Either leaseId or invoiceId is required",
        400
      );
    }

    // Validate lease ID
    if (leaseId && !isValidObjectId(leaseId)) {
      return createErrorResponse("Invalid lease ID", 400);
    }

    if (invoiceId && !isValidObjectId(invoiceId)) {
      return createErrorResponse("Invalid invoice ID", 400);
    }

    const limiter = rateLimit({
      ...rateLimitConfigs.email,
      keyGenerator: () => userBasedKeyGenerator(user.id),
    });
    const rateLimitResult = limiter.check(request);
    if (!rateLimitResult.success) {
      return createRateLimitResponse(
        "Too many invoice emails. Please try again later.",
        rateLimitResult.resetTime,
      );
    }

    // Find the lease to verify it exists and get additional context
    const lease = leaseId
      ? await Lease.findById(leaseId)
          .populate("tenantId", "firstName lastName email")
          .populate(
            "propertyId",
            "name address units._id units.unitNumber",
          )
      : null;

    if (leaseId && !lease) {
      return createErrorResponse("Lease not found", 404);
    }

    let invoice = null;

    if (invoiceId) {
      invoice = await Invoice.findById(invoiceId)
        .populate("tenantId", "firstName lastName email")
        .populate(
          "propertyId",
          "name address units._id units.unitNumber",
        );

      if (!invoice) {
        return createErrorResponse("Invoice not found", 404);
      }
    } else if (leaseId) {
      invoice = await Invoice.findOne({ leaseId })
        .sort({ issueDate: -1 })
        .populate("tenantId", "firstName lastName email")
        .populate(
          "propertyId",
          "name address units._id units.unitNumber",
        );
    }

    const invoiceTenant = invoice?.tenantId as unknown as
      | { firstName?: string; lastName?: string; email?: string }
      | undefined;
    const leaseTenant = lease?.tenantId as unknown as
      | { firstName?: string; lastName?: string; email?: string }
      | undefined;
    const resolvedRequest = resolveInvoiceEmailRequest(
      {
        to: requestedRecipient,
        subject: requestedSubject,
        message: requestedMessage,
        invoiceNumber: requestedInvoiceNumber,
      },
      {
        tenantEmail: invoiceTenant?.email || leaseTenant?.email,
        invoiceNumber: invoice?.invoiceNumber,
      },
    );
    if (!resolvedRequest.success) {
      return createErrorResponse(resolvedRequest.error, 400);
    }
    const {
      recipient,
      invoiceNumber: resolvedInvoiceNumber,
      subject,
      message,
    } = resolvedRequest.data;

    const emailConfig = await getEmailConfig();
    if (!emailConfig.configured) {
      return createErrorResponse(
        "Email is not configured. Configure SMTP in Settings > Email Configuration first.",
        503,
      );
    }

    // Initialize email service
    const emailService = new EmailService();

    // Generate PDF using the email service
    let pdfBuffer: Buffer;
    let fileName = `invoice_${Date.now()}.pdf`;
    let printable: any | null = null;

    // Fetch company info from display settings
    const companyInfo = await getCompanyInfoServer();

    // App-wide currency from the global display owner's settings — NOT the
    // requesting user's own document (a non-owner admin/manager has an
    // untouched default there, which silently emailed wrong-currency invoices).
    const { resolveGlobalCurrencyCode } = await import(
      "@/lib/utils/company-info-server"
    );
    const currencyCode = await resolveGlobalCurrencyCode();

    if (invoice) {
      pdfBuffer = await generateInvoicePdfBuffer(
        invoice as any,
        currencyCode
      );
      fileName = `${invoice.invoiceNumber || invoice._id}.pdf`;
    } else {
      // Build invoice from lease data using shared builder
      const invoiceData = buildPrintableInvoiceFromLease(lease as any, {
        invoiceNumber: resolvedInvoiceNumber,
        issueDate: new Date(),
        dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        companyInfo: companyInfo || undefined,
      });
      printable = invoiceData;

      // Generate PDF using shared service (same as invoice path)
      pdfBuffer = await generateInvoicePdfBuffer(
        invoiceData as any,
        currencyCode
      );
      fileName = `${resolvedInvoiceNumber || `invoice_${Date.now()}`}.pdf`;
    }

    // Prepare email content
    const invoiceProperty = invoice?.propertyId as unknown as
      | { name?: string }
      | undefined;
    const leaseProperty = lease?.propertyId as unknown as
      | { name?: string }
      | undefined;

    const tenantName = invoiceTenant
      ? `${invoiceTenant.firstName || ""} ${
          invoiceTenant.lastName || ""
        }`.trim() ||
        invoiceTenant.email ||
        "Tenant"
      : leaseTenant
      ? `${leaseTenant.firstName || ""} ${leaseTenant.lastName || ""}`.trim()
      : "Tenant";

    // Leave undefined when unknown so the template omits the row rather than
    // printing the literal word "Property".
    const propertyName = invoiceProperty?.name || leaseProperty?.name || undefined;

    // Business name/colour from Branding settings, so the email header, sign-off
    // and copyright line match the rest of the tenant's experience.
    const brand = await resolveBrandIdentity();

    // currencyCode already resolved above

    // Compute amount due and due date where available for richer email content
    let amountDue: number | undefined = undefined;
    let dueDate: Date | undefined = undefined;
    if (invoice) {
      amountDue = Number(
        invoice.balanceRemaining ?? invoice.totalAmount ?? invoice.subtotal ?? 0
      );
      dueDate = invoice.dueDate ? new Date(invoice.dueDate) : undefined;
    } else if (printable) {
      amountDue = Number(
        printable.balanceRemaining ??
          printable.totalAmount ??
          printable.subtotal ??
          0
      );
      dueDate = printable.dueDate ? new Date(printable.dueDate) : undefined;
    }

    // Add formatted amount to the message body if not already present
    const formattedAmount =
      typeof amountDue === "number"
        ? formatCurrency(amountDue, currencyCode)
        : undefined;
    const dueDateText = dueDate
      ? ` due on ${dueDate.toLocaleDateString()}`
      : "";
    const enhancedMessage =
      formattedAmount && message && !message.includes(formattedAmount)
        ? `${message}\n\nTotal due: ${formattedAmount}${dueDateText}`
        : message;

    const emailContent = buildInvoiceEmailHtml({
      message: enhancedMessage,
      propertyName,
      tenantName,
      invoiceNumber: resolvedInvoiceNumber,
      amountDue,
      dueDate,
      currencyCode,
      companyName: brand.name,
      brandColor: brand.color,
      portalUrl: brand.appUrl,
    });

    // Send email with PDF attachment
    const emailSent = await emailService.sendEmailWithAttachments(
      recipient,
      {
        subject,
        html: emailContent,
        text: enhancedMessage, // Fallback text version
      },
      [
        {
          filename: fileName,
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ]
    );

    if (emailSent) {
      let deliveryTracked = true;
      if (invoice) {
        try {
          await Invoice.updateOne(
            { _id: invoice._id },
            {
              $set: {
                emailSent: true,
                emailSentDate: new Date(),
              },
            },
          );
        } catch (trackingError) {
          deliveryTracked = false;
          // The message has already left the SMTP server. Do not return a false
          // failure that encourages the user to resend a duplicate email.
          console.error("Invoice email sent but tracking update failed:", trackingError);
        }
      }

      // Record the send in the tenant's communication history alongside the
      // automated notices, so the timeline answers "what has this tenant been
      // sent, and who sent it" rather than only covering the scheduled ones.
      //
      // The key carries a fresh id rather than a schedule slot: a manual resend
      // is a deliberate act by a person, so unlike an automated notice it must
      // never be deduplicated away.
      try {
        await CommunicationLog.create({
          channel: "email",
          kind: "manual_invoice_email",
          dedupeKey: `manual_invoice_email:${new mongoose.Types.ObjectId().toString()}`,
          status: "sent",
          attempts: 1,
          recipientUserId:
            (invoiceTenant as any)?._id ?? (leaseTenant as any)?._id,
          recipientEmail: recipient.toLowerCase(),
          recipientRole: "tenant",
          invoiceId: invoice?._id,
          leaseId: invoice?.leaseId ?? lease?._id,
          propertyId: (invoiceProperty as any)?._id ?? (leaseProperty as any)?._id,
          subject,
          sentAt: new Date(),
          lastAttemptAt: new Date(),
          metadata: {
            automatic: false,
            invoiceNumber: resolvedInvoiceNumber,
            sentByUserId: user.id,
            sentByEmail: user.email,
          },
        });
      } catch (logError) {
        // History is a record of the send, not a precondition for it.
        console.error("Failed to record invoice email in history:", logError);
      }

      return createSuccessResponse(
        {
          message: "Invoice email sent successfully",
          to: recipient,
          subject,
          fileName,
          leaseId,
          invoiceId,
          deliveryTracked,
          sentAt: new Date().toISOString(),
        },
        "Invoice emailed successfully"
      );
    } else {
      return createErrorResponse("Failed to send email", 500);
    }
  } catch (error) {
    console.error("Failed to send invoice email:", error);
    return handleApiError(error, "Failed to send invoice email");
  }
});
