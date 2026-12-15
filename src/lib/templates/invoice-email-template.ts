/**
 * PropertyPro - Invoice Email Template
 * Shared HTML template for emailing invoices to tenants
 */

interface InvoiceEmailTemplateOptions {
  message: string;
  propertyName?: string;
  tenantName?: string;
  invoiceNumber?: string;
  amountDue?: number;
  dueDate?: Date;
  currencyCode?: string;
  /**
   * Business name from Branding settings. Callers should resolve it with
   * `resolveBrandIdentity()` rather than passing a literal — the env fallback
   * here exists only so a missed caller degrades to APP_NAME, not to the
   * hardcoded product name.
   */
  companyName?: string;
  /** Primary colour from Branding settings, used for the header and CTA. */
  brandColor?: string;
  /** Absolute portal base URL; defaults to the APP_URL/NEXTAUTH_URL env pair. */
  portalUrl?: string;
}
import { formatCurrency } from "@/lib/utils/formatting";
import { getAppBaseUrl } from "@/lib/utils/app-base-url";
import { DEFAULT_BRAND_COLOR } from "@/lib/utils/company-info-server";

export function escapeInvoiceEmailHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Only let a well-formed colour reach a `style` attribute — a branding value is
 * admin-controlled but still stored data, and it is interpolated into raw CSS.
 */
function safeBrandColor(value: unknown): string {
  const raw = String(value ?? "").trim();
  return /^#[0-9a-f]{3}$|^#[0-9a-f]{6}$/i.test(raw) ? raw : DEFAULT_BRAND_COLOR;
}

export function buildInvoiceEmailHtml(
  options: InvoiceEmailTemplateOptions
): string {
  const {
    message,
    propertyName,
    tenantName = "Tenant",
    invoiceNumber,
    amountDue,
    dueDate,
    currencyCode,
    companyName = process.env.APP_NAME || "PropertyPro",
    brandColor,
    portalUrl,
  } = options;

  const accent = safeBrandColor(brandColor);

  const messageHtml = (message || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map(escapeInvoiceEmailHtml)
    .join("<br>");

  const safePropertyName = escapeInvoiceEmailHtml(propertyName);
  const safeTenantName = escapeInvoiceEmailHtml(tenantName);
  const safeInvoiceNumber = escapeInvoiceEmailHtml(invoiceNumber);
  const safeCompanyName = escapeInvoiceEmailHtml(companyName);
  const portalBaseUrl = escapeInvoiceEmailHtml(
    portalUrl || getAppBaseUrl(),
  ).replace(/\/$/, "");

  const amountHtml =
    typeof amountDue === "number"
      ? `<p style="margin: 5px 0;"><strong>Total Due:</strong> ${escapeInvoiceEmailHtml(
          formatCurrency(amountDue, currencyCode),
        )}</p>`
      : "";

  const dueDateHtml = dueDate
    ? `<p style="margin: 5px 0;"><strong>Due Date:</strong> ${escapeInvoiceEmailHtml(
        dueDate.toLocaleDateString(),
      )}</p>`
    : "";

  return `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="background: ${accent}; color: white; padding: 30px; border-radius: 10px 10px 0 0; text-align: center;">
          <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${safeCompanyName}</h1>
          <p style="margin: 10px 0 0 0; opacity: 0.9;">Invoice</p>
        </div>
        
        <div style="background: white; padding: 30px; border-radius: 0 0 10px 10px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
          <h2 style="color: #333; margin-top: 0;">Lease Invoice</h2>
          
          <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 20px 0;">
            ${messageHtml}
          </div>
          
          <div style="background: #f1f5f9; padding: 15px; border-radius: 8px; margin: 20px 0;">
            <h3 style="color: ${accent}; margin: 0 0 10px 0;">Invoice Details</h3>
            ${
              propertyName
                ? `<p style="margin: 5px 0;"><strong>Property:</strong> ${safePropertyName}</p>`
                : ""
            }
            <p style="margin: 5px 0;"><strong>Tenant:</strong> ${safeTenantName}</p>
            ${
              invoiceNumber
                ? `<p style="margin: 5px 0;"><strong>Invoice Number:</strong> ${safeInvoiceNumber}</p>`
                : ""
            }
            ${amountHtml}
            ${dueDateHtml}
            <p style="margin: 5px 0;"><strong>Generated:</strong> ${new Date().toLocaleDateString()}</p>
          </div>
          
          <div style="background: #fff3e0; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ff9800;">
            <p style="margin: 0; color: #e65100;">
              <strong>📎 Attachment:</strong> Your lease invoice is attached as a PDF document.
            </p>
          </div>
          
          <div style="margin: 30px 0; text-align: center;">
            <a href="${portalBaseUrl}/dashboard"
               style="background: ${accent}; color: #ffffff; padding: 12px 30px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: 500;">
              Access Your Portal
            </a>
          </div>
          
          <div style="border-top: 1px solid #eee; padding-top: 20px; margin-top: 30px; color: #666; font-size: 14px;">
            <p>If you have any questions about this invoice, please contact your property manager or reply to this email.</p>
            <p style="margin-bottom: 0;">Best regards,<br>${safeCompanyName}</p>
          </div>
        </div>
        
        <div style="text-align: center; padding: 20px; color: #999; font-size: 12px;">
          <p>This email was sent from ${safeCompanyName}.</p>
          <p>© ${new Date().getFullYear()} ${safeCompanyName}. All rights reserved.</p>
        </div>
      </div>
    `;
}
