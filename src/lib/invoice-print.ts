/**
 * PropertyPro - Invoice Print Utilities
 * Client-side print/download for invoices. All output goes through the
 * shared pdf-renderer (same design as the server-generated PDFs), so an
 * invoice looks identical no matter where it is printed or downloaded from.
 */

import {
  InvoiceAddress,
  InvoiceCompanyInfo,
  InvoiceLineItemInfo,
  InvoicePartyInfo,
  InvoicePropertyInfo,
  NormalizeInvoiceOptions,
  NormalizedInvoice,
  getInvoicePdfFileName,
  normalizeInvoiceForPrint,
} from "@/lib/invoice/invoice-shared";
import { fetchLogoAsDataUrl } from "@/lib/invoice/logo-utils";

export type PrintableInvoiceAddress = InvoiceAddress;
export type PrintableInvoiceLineItem = InvoiceLineItemInfo;
export type PrintableInvoiceParty = InvoicePartyInfo;
export type PrintableInvoiceProperty = InvoicePropertyInfo;
export type PrintableInvoice = NormalizedInvoice;
type InvoiceCompanyInfoInput =
  | Partial<InvoiceCompanyInfo>
  | Promise<Partial<InvoiceCompanyInfo> | null | undefined>
  | null;

function ensurePrintableInvoice(
  invoice: PrintableInvoice | unknown,
  options?: NormalizeInvoiceOptions
): NormalizedInvoice {
  if (
    invoice &&
    typeof invoice === "object" &&
    (invoice as NormalizedInvoice).statusMeta &&
    (invoice as NormalizedInvoice).totals
  ) {
    if (options?.companyInfo) {
      return normalizeInvoiceForPrint(invoice, options);
    }

    return invoice as NormalizedInvoice;
  }

  return normalizeInvoiceForPrint(invoice, options);
}

/**
 * Resolve the company logo to an inline base64 data URL.
 *
 * The branding logo comes from settings as either a relative path
 * (e.g. "/favicon.ico") or a cross-origin URL (R2 storage). Cross-origin
 * logos can't be fetched directly from the browser (CORS), so absolute URLs
 * are routed through the same-origin `/api/branding/logo` proxy before being
 * converted to a data URL. Inlining makes the logo render synchronously in
 * the PDF renderer. Falls back to the original logo value if it can't be
 * fetched.
 */
export async function resolveInvoiceLogo(
  invoice: PrintableInvoice | unknown,
  options?: NormalizeInvoiceOptions
): Promise<NormalizedInvoice> {
  const normalized = ensurePrintableInvoice(invoice, options);
  const logo =
    typeof normalized.companyInfo.logo === "string"
      ? normalized.companyInfo.logo.trim()
      : "";

  if (!logo || logo.startsWith("data:")) {
    return normalized;
  }

  const fetchTarget = /^https?:\/\//i.test(logo)
    ? `/api/branding/logo?src=${encodeURIComponent(logo)}`
    : logo;

  try {
    const { dataUrl } = await fetchLogoAsDataUrl(fetchTarget);
    if (dataUrl) {
      return {
        ...normalized,
        companyInfo: { ...normalized.companyInfo, logo: dataUrl },
      };
    }
  } catch {
    // Best effort: keep the original logo URL as a fallback.
  }

  return normalized;
}

/**
 * Download an invoice as a PDF rendered with the shared pdf-renderer
 * (identical output to the server-side /api/invoices/[id]/pdf).
 */
export async function downloadInvoiceAsPDFDirect(
  invoice: PrintableInvoice | unknown,
  companyInfo?: InvoiceCompanyInfoInput
): Promise<void> {
  try {
    // Resolve the logo through the same-origin proxy first — the renderer
    // can't fetch cross-origin (R2) logo URLs from the browser.
    const resolvedCompanyInfo = await Promise.resolve(companyInfo);
    const normalized = await resolveInvoiceLogo(invoice, {
      companyInfo: resolvedCompanyInfo || undefined,
    });
    const { default: jsPDF } = await import("jspdf");
    const { renderInvoicePdf } = await import("@/lib/invoice/pdf-renderer");

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
    });

    await renderInvoicePdf(pdf, normalized, { includeNotes: true });

    const fileName = getInvoicePdfFileName(
      normalized.invoiceNumber || normalized._id || Date.now()
    );
    pdf.save(fileName);
  } catch (error) {
    console.error("Failed to generate PDF:", error);
    throw new Error(
      `PDF generation failed: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

/**
 * Print an invoice: renders the same PDF as download and opens it in a new
 * window with the print dialog.
 */
export async function printInvoiceDirect(
  invoice: PrintableInvoice | unknown,
  companyInfo?: InvoiceCompanyInfoInput
): Promise<void> {
  // Open immediately while the click still has browser user activation.
  // Waiting for logo/PDF rendering before window.open() is a common reason
  // invoice printing is silently blocked by popup protection.
  let printWindow: Window | null = null;
  try {
    printWindow = window.open("", "_blank");
    if (!printWindow) {
      throw new Error("Allow popups to print this invoice");
    }
    const targetWindow = printWindow;
    targetWindow.document.title = "Preparing invoice…";
    targetWindow.document.body.textContent = "Preparing invoice for printing…";

    const resolvedCompanyInfo = await Promise.resolve(companyInfo);
    const normalized = await resolveInvoiceLogo(invoice, {
      companyInfo: resolvedCompanyInfo || undefined,
    });
    const { default: jsPDF } = await import("jspdf");
    const { renderInvoicePdf } = await import("@/lib/invoice/pdf-renderer");

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
    });

    await renderInvoicePdf(pdf, normalized, { includeNotes: true });

    const pdfBlob = pdf.output("blob");
    const pdfUrl = URL.createObjectURL(pdfBlob);
    const cleanup = () => URL.revokeObjectURL(pdfUrl);
    targetWindow.addEventListener("afterprint", cleanup, { once: true });
    targetWindow.onload = () => {
      window.setTimeout(() => {
        targetWindow.focus();
        targetWindow.print();
      }, 250);
    };
    targetWindow.location.replace(pdfUrl);
    window.setTimeout(cleanup, 60_000);
  } catch (error) {
    printWindow?.close();
    console.error("Failed to print invoice:", error);
    throw new Error(
      `Print failed: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}
