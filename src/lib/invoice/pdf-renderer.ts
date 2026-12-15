/**
 * PropertyPro - Invoice PDF Renderer
 *
 * Renders the SAME design as the on-screen invoice (InvoiceDocument.tsx,
 * the accounting-style document): "Invoice" heading with the company logo on
 * the right, meta rows, Bill From / Bill To columns, a bordered line-items
 * table and right-aligned totals. Keep the two in sync — the PDF a user
 * downloads must look like the invoice they saw on screen.
 *
 * Used by every PDF path: client print/download (invoice-print.ts) and the
 * server /api/invoices/[id]/pdf + email attachments (invoice-pdf.service).
 */

import type jsPDF from "jspdf";
import {
  NormalizedInvoice,
  formatInvoicePropertyLine,
} from "@/lib/invoice/invoice-shared";
import {
  deriveCompanyInitials,
  fetchLogoAsDataUrl,
} from "@/lib/invoice/logo-utils";
import { formatCurrency } from "@/lib/utils/formatting";

// ============================================================================
// CONFIGURATION & CONSTANTS
// ============================================================================

/** Page layout constants (A4 in mm) */
const PAGE = {
  WIDTH: 210,
  HEIGHT: 297,
  MARGIN_LEFT: 20,
  MARGIN_RIGHT: 20,
  MARGIN_TOP: 20,
  MARGIN_BOTTOM: 20,
  CONTENT_WIDTH: 170, // WIDTH - MARGIN_LEFT - MARGIN_RIGHT
} as const;

/** Color palette — mirrors the on-screen document (Tailwind grays) */
const COLORS = {
  PRIMARY: [17, 24, 39] as [number, number, number], // near black
  SECONDARY: [75, 85, 99] as [number, number, number], // medium gray
  MUTED: [107, 114, 128] as [number, number, number], // light gray
  HEADER_BG: [246, 247, 249] as [number, number, number], // table head bg
  NOTES_BG: [249, 250, 251] as [number, number, number],
  BORDER: [229, 231, 235] as [number, number, number],
  ACCENT: [5, 150, 105] as [number, number, number], // emerald-600
  DANGER: [220, 38, 38] as [number, number, number], // red-600
  WHITE: [255, 255, 255] as [number, number, number],
} as const;

const FONTS = {
  FAMILY: "helvetica",
  SIZES: {
    TITLE: 20,
    BODY: 10,
    SMALL: 9,
    TINY: 8,
  },
} as const;

// ============================================================================
// TYPES
// ============================================================================

export interface InvoicePdfRenderOptions {
  includeNotes?: boolean;
  includePaymentInstructions?: boolean;
}

interface RenderContext {
  pdf: jsPDF;
  y: number;
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

function isApproximatelyZero(value: number): boolean {
  return Math.abs(value) < 1e-6;
}

function money(amount: number, currencyCode?: string): string {
  const normalized = isApproximatelyZero(amount) ? 0 : amount;
  return formatCurrency(normalized, currencyCode);
}

function formatDate(value?: Date | string | null): string {
  if (!value) return "—";
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function setTextColor(
  pdf: jsPDF,
  color: readonly [number, number, number]
): void {
  pdf.setTextColor(color[0], color[1], color[2]);
}

function setFillColor(
  pdf: jsPDF,
  color: readonly [number, number, number]
): void {
  pdf.setFillColor(color[0], color[1], color[2]);
}

function setDrawColor(
  pdf: jsPDF,
  color: readonly [number, number, number]
): void {
  pdf.setDrawColor(color[0], color[1], color[2]);
}

/** #rrggbb → rgb tuple (statusMeta colors come as hex strings) */
function hexToRgb(hex: string): [number, number, number] {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return [107, 114, 128];
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** Check if we need a new page and add one if necessary */
function ensureSpace(ctx: RenderContext, requiredHeight: number): void {
  const maxY = PAGE.HEIGHT - PAGE.MARGIN_BOTTOM;
  if (ctx.y + requiredHeight > maxY) {
    ctx.pdf.addPage();
    ctx.y = PAGE.MARGIN_TOP;
  }
}

// ============================================================================
// SECTIONS
// ============================================================================

/** "Invoice" heading + company logo (or initials) on the right */
async function renderHeader(
  ctx: RenderContext,
  invoice: NormalizedInvoice
): Promise<void> {
  const { pdf } = ctx;
  const company = invoice.companyInfo;

  pdf.setFont(FONTS.FAMILY, "bold");
  pdf.setFontSize(FONTS.SIZES.TITLE);
  setTextColor(pdf, COLORS.PRIMARY);
  pdf.text("Invoice", PAGE.MARGIN_LEFT, ctx.y + 6);

  // Logo (12mm square, right aligned) — falls back to initials
  const logoSize = 12;
  const logoX = PAGE.WIDTH - PAGE.MARGIN_RIGHT - logoSize;
  const logoY = ctx.y - 2;
  let logoRendered = false;

  if (company.logo) {
    try {
      const logoData = await fetchLogoAsDataUrl(company.logo);
      if (logoData.dataUrl && logoData.format) {
        pdf.addImage(
          logoData.dataUrl,
          logoData.format,
          logoX,
          logoY,
          logoSize,
          logoSize,
          undefined,
          "FAST"
        );
        logoRendered = true;
      }
    } catch (error) {
      console.warn("Failed to render company logo in PDF:", error);
    }
  }

  if (!logoRendered) {
    setFillColor(pdf, COLORS.ACCENT);
    pdf.roundedRect(logoX, logoY, logoSize, logoSize, 2, 2, "F");
    pdf.setFont(FONTS.FAMILY, "bold");
    pdf.setFontSize(11);
    setTextColor(pdf, COLORS.WHITE);
    pdf.text(
      deriveCompanyInitials(company.name),
      logoX + logoSize / 2,
      logoY + logoSize / 2 + 1.5,
      { align: "center" }
    );
  }

  ctx.y += 16;
}

/** Meta rows: Invoice number / Date of issue / Date due / Status pill */
function renderMeta(ctx: RenderContext, invoice: NormalizedInvoice): void {
  const { pdf } = ctx;
  const labelX = PAGE.MARGIN_LEFT;
  const valueX = PAGE.MARGIN_LEFT + 40;
  const rowHeight = 6;

  const rows: Array<{ label: string; value: string }> = [
    { label: "Invoice number", value: invoice.invoiceNumber || "—" },
    { label: "Date of issue", value: formatDate(invoice.issueDate) },
    { label: "Date due", value: formatDate(invoice.dueDate) },
  ];

  pdf.setFontSize(FONTS.SIZES.BODY);
  rows.forEach((row) => {
    pdf.setFont(FONTS.FAMILY, "bold");
    setTextColor(pdf, COLORS.PRIMARY);
    pdf.text(row.label, labelX, ctx.y);
    pdf.setFont(FONTS.FAMILY, "normal");
    setTextColor(pdf, COLORS.MUTED);
    pdf.text(row.value, valueX, ctx.y);
    ctx.y += rowHeight;
  });

  // Status pill (same colors as the on-screen badge)
  pdf.setFont(FONTS.FAMILY, "bold");
  setTextColor(pdf, COLORS.PRIMARY);
  pdf.text("Status", labelX, ctx.y);

  const label = invoice.statusMeta.label;
  pdf.setFontSize(FONTS.SIZES.SMALL);
  const textWidth = pdf.getTextWidth(label);
  const pillHeight = 6;
  const pillWidth = textWidth + 7;
  const pillY = ctx.y - 4.5;
  setFillColor(pdf, hexToRgb(invoice.statusMeta.badgeBackground));
  pdf.roundedRect(
    valueX,
    pillY,
    pillWidth,
    pillHeight,
    1.5,
    1.5,
    "F"
  );
  setTextColor(pdf, hexToRgb(invoice.statusMeta.badgeColor));
  pdf.text(label, valueX + pillWidth / 2, pillY + pillHeight / 2, {
    align: "center",
    baseline: "middle",
  });
  pdf.setFont(FONTS.FAMILY, "normal");
  pdf.setFontSize(FONTS.SIZES.BODY);

  ctx.y += 8;

  // Divider
  setDrawColor(ctx.pdf, COLORS.BORDER);
  pdf.setLineWidth(0.3);
  pdf.line(
    PAGE.MARGIN_LEFT,
    ctx.y,
    PAGE.MARGIN_LEFT + PAGE.CONTENT_WIDTH,
    ctx.y
  );
  ctx.y += 8;
}

/** One Bill From / Bill To column; returns the y after its last line */
function renderParty(
  pdf: jsPDF,
  x: number,
  y: number,
  title: string,
  lines: string[],
  maxWidth: number
): number {
  pdf.setFont(FONTS.FAMILY, "bold");
  pdf.setFontSize(FONTS.SIZES.TINY);
  setTextColor(pdf, COLORS.MUTED);
  pdf.text(title.toUpperCase(), x, y);

  let currentY = y + 5.5;
  pdf.setFontSize(FONTS.SIZES.SMALL);

  lines
    .filter((line) => line && line.trim().length > 0)
    .forEach((line, index) => {
      pdf.setFont(FONTS.FAMILY, index === 0 ? "bold" : "normal");
      setTextColor(pdf, index === 0 ? COLORS.PRIMARY : COLORS.SECONDARY);
      const wrapped = pdf.splitTextToSize(String(line), maxWidth);
      wrapped.forEach((wrappedLine: string) => {
        pdf.text(wrappedLine, x, currentY);
        currentY += 4.5;
      });
    });

  pdf.setFont(FONTS.FAMILY, "normal");
  return currentY;
}

function renderParties(ctx: RenderContext, invoice: NormalizedInvoice): void {
  const company = invoice.companyInfo;
  const tenant = invoice.tenant || {};
  const property = invoice.property || {};

  const tenantName =
    [tenant.firstName, tenant.lastName].filter(Boolean).join(" ") ||
    tenant.name ||
    "—";
  const propertyLine = formatInvoicePropertyLine(property, invoice.unitNumber);

  const columnWidth = PAGE.CONTENT_WIDTH / 2 - 5;
  const leftEnd = renderParty(
    ctx.pdf,
    PAGE.MARGIN_LEFT,
    ctx.y,
    "Bill From",
    [
      company.name || "—",
      company.address || "",
      company.phone || "",
      company.email || "",
    ],
    columnWidth
  );
  const rightEnd = renderParty(
    ctx.pdf,
    PAGE.MARGIN_LEFT + PAGE.CONTENT_WIDTH / 2 + 5,
    ctx.y,
    "Bill To",
    [
      tenantName,
      typeof tenant.phone === "string" ? tenant.phone : "",
      typeof tenant.email === "string" ? tenant.email : "",
      propertyLine,
    ],
    columnWidth
  );

  ctx.y = Math.max(leftEnd, rightEnd) + 6;
}

/** Line items table — same columns as the on-screen table */
function renderLineItems(ctx: RenderContext, invoice: NormalizedInvoice): void {
  const { pdf } = ctx;

  ensureSpace(ctx, 30);

  pdf.setFont(FONTS.FAMILY, "bold");
  pdf.setFontSize(FONTS.SIZES.BODY);
  setTextColor(pdf, COLORS.PRIMARY);
  pdf.text("Invoice details", PAGE.MARGIN_LEFT, ctx.y);
  ctx.y += 5;

  const currency = invoice.currencyCode;
  const x = PAGE.MARGIN_LEFT;
  const width = PAGE.CONTENT_WIDTH;
  const hasUnit = Boolean(invoice.unitNumber?.trim());

  // Column right edges / positions
  const col = hasUnit
    ? {
        index: x + 3,
        description: x + 11,
        descriptionWidth: 55,
        unit: x + 72,
        unitWidth: 25,
        qtyRight: x + 112,
        unitRight: x + 142,
        totalRight: x + width - 3,
      }
    : {
        index: x + 3,
        description: x + 11,
        descriptionWidth: 84,
        unit: x + 72,
        unitWidth: 0,
        qtyRight: x + 112,
        unitRight: x + 142,
        totalRight: x + width - 3,
      };

  const drawHeaderRow = () => {
    setFillColor(pdf, COLORS.HEADER_BG);
    setDrawColor(pdf, COLORS.BORDER);
    pdf.setLineWidth(0.3);
    pdf.rect(x, ctx.y, width, 8, "FD");
    pdf.setFont(FONTS.FAMILY, "bold");
    pdf.setFontSize(FONTS.SIZES.SMALL);
    setTextColor(pdf, COLORS.MUTED);
    const textY = ctx.y + 5.4;
    pdf.text("#", col.index, textY);
    pdf.text("Description", col.description, textY);
    if (hasUnit) {
      pdf.text("Unit", col.unit, textY);
    }
    pdf.text("Qty", col.qtyRight, textY, { align: "right" });
    pdf.text("Unit price", col.unitRight, textY, { align: "right" });
    pdf.text("Total", col.totalRight, textY, { align: "right" });
    ctx.y += 8;
    pdf.setFont(FONTS.FAMILY, "normal");
  };

  drawHeaderRow();

  const items = invoice.lineItems || [];
  if (items.length === 0) {
    setDrawColor(pdf, COLORS.BORDER);
    pdf.rect(x, ctx.y, width, 10, "D");
    pdf.setFontSize(FONTS.SIZES.SMALL);
    setTextColor(pdf, COLORS.MUTED);
    pdf.text("No line items", x + width / 2, ctx.y + 6.5, { align: "center" });
    ctx.y += 10;
    return;
  }

  pdf.setFontSize(FONTS.SIZES.SMALL);

  items.forEach((item, index) => {
    const descriptionLines = pdf.splitTextToSize(
      String(item.description || "—"),
      col.descriptionWidth
    );
    const unitLines = hasUnit
      ? pdf.splitTextToSize(String(invoice.unitNumber), col.unitWidth)
      : [];
    const rowHeight = Math.max(
      8,
      Math.max(descriptionLines.length, unitLines.length) * 4.5 + 3.5,
    );

    // Keep each row on one page; repeat the header after a break
    const maxY = PAGE.HEIGHT - PAGE.MARGIN_BOTTOM;
    if (ctx.y + rowHeight > maxY) {
      pdf.addPage();
      ctx.y = PAGE.MARGIN_TOP;
      drawHeaderRow();
      pdf.setFontSize(FONTS.SIZES.SMALL);
    }

    // Row borders (left/right/bottom) so the table reads as one bordered box
    setDrawColor(pdf, COLORS.BORDER);
    pdf.setLineWidth(0.3);
    pdf.line(x, ctx.y, x, ctx.y + rowHeight);
    pdf.line(x + width, ctx.y, x + width, ctx.y + rowHeight);
    pdf.line(x, ctx.y + rowHeight, x + width, ctx.y + rowHeight);

    const textY = ctx.y + 5.4;
    setTextColor(pdf, COLORS.MUTED);
    pdf.text(String(index + 1), col.index, textY);

    setTextColor(pdf, COLORS.PRIMARY);
    descriptionLines.forEach((line: string, lineIndex: number) => {
      pdf.text(line, col.description, textY + lineIndex * 4.5);
    });
    unitLines.forEach((line: string, lineIndex: number) => {
      pdf.text(line, col.unit, textY + lineIndex * 4.5);
    });

    const quantity = item.quantity ?? 1;
    const unitPrice = item.unitPrice ?? item.total;
    pdf.text(String(quantity), col.qtyRight, textY, { align: "right" });
    pdf.text(money(unitPrice, currency), col.unitRight, textY, {
      align: "right",
    });
    pdf.setFont(FONTS.FAMILY, "bold");
    pdf.text(money(item.total, currency), col.totalRight, textY, {
      align: "right",
    });
    pdf.setFont(FONTS.FAMILY, "normal");

    ctx.y += rowHeight;
  });
}

/** Right-aligned totals column (Subtotal / Tax / Discount / Total / Paid / Balance) */
function renderTotals(ctx: RenderContext, invoice: NormalizedInvoice): void {
  const { pdf } = ctx;
  const currency = invoice.currencyCode;
  const totals = invoice.totals;

  const blockWidth = 70;
  const labelX = PAGE.MARGIN_LEFT + PAGE.CONTENT_WIDTH - blockWidth;
  const valueX = PAGE.MARGIN_LEFT + PAGE.CONTENT_WIDTH;

  ctx.y += 6;

  const row = (
    label: string,
    value: string,
    opts: {
      bold?: boolean;
      size?: number;
      labelColor?: readonly [number, number, number];
      valueColor?: readonly [number, number, number];
    } = {}
  ) => {
    ensureSpace(ctx, 7);
    pdf.setFontSize(opts.size ?? FONTS.SIZES.SMALL);
    pdf.setFont(FONTS.FAMILY, opts.bold ? "bold" : "normal");
    setTextColor(pdf, opts.labelColor ?? COLORS.MUTED);
    pdf.text(label, labelX, ctx.y);
    setTextColor(pdf, opts.valueColor ?? COLORS.PRIMARY);
    pdf.text(value, valueX, ctx.y, { align: "right" });
    ctx.y += 6;
  };

  row("Subtotal", money(totals.subtotal, currency));
  if (!isApproximatelyZero(totals.taxAmount)) {
    row("Tax", money(totals.taxAmount, currency));
  }
  if (!isApproximatelyZero(totals.discountAmount)) {
    row("Discount", `-${money(totals.discountAmount, currency)}`, {
      valueColor: COLORS.DANGER,
    });
  }

  // Divider above the total
  ensureSpace(ctx, 14);
  setDrawColor(pdf, COLORS.BORDER);
  pdf.setLineWidth(0.3);
  pdf.line(labelX, ctx.y, valueX, ctx.y);
  ctx.y += 6;
  row("Total", money(totals.total, currency), {
    bold: true,
    size: 11,
    labelColor: COLORS.PRIMARY,
  });

  if (totals.amountPaid > 0) {
    row("Amount paid", money(totals.amountPaid, currency), {
      valueColor: COLORS.ACCENT,
    });
    row("Balance due", money(totals.balanceDue, currency), {
      bold: true,
      labelColor: COLORS.PRIMARY,
    });
  }
}

/** Notes block (light box, like the on-screen document) */
function renderNotes(ctx: RenderContext, invoice: NormalizedInvoice): void {
  const notes = (invoice.notes || "").trim();
  if (!notes) return;

  const { pdf } = ctx;
  const x = PAGE.MARGIN_LEFT;
  const width = PAGE.CONTENT_WIDTH;

  pdf.setFontSize(FONTS.SIZES.SMALL);
  const wrapped = pdf.splitTextToSize(notes, width - 8);
  const boxHeight = wrapped.length * 4.5 + 12;

  ensureSpace(ctx, boxHeight + 4);
  ctx.y += 2;

  setFillColor(pdf, COLORS.NOTES_BG);
  setDrawColor(pdf, COLORS.BORDER);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(x, ctx.y, width, boxHeight, 1.5, 1.5, "FD");

  pdf.setFont(FONTS.FAMILY, "bold");
  setTextColor(pdf, COLORS.PRIMARY);
  pdf.text("Notes", x + 4, ctx.y + 6);

  pdf.setFont(FONTS.FAMILY, "normal");
  setTextColor(pdf, COLORS.SECONDARY);
  wrapped.forEach((line: string, index: number) => {
    pdf.text(line, x + 4, ctx.y + 11.5 + index * 4.5);
  });

  ctx.y += boxHeight + 4;
}

/** Page numbers on multi-page invoices */
function renderPageNumbers(pdf: jsPDF): void {
  const pageCount = pdf.getNumberOfPages();
  if (pageCount <= 1) return;

  for (let page = 1; page <= pageCount; page++) {
    pdf.setPage(page);
    pdf.setFont(FONTS.FAMILY, "normal");
    pdf.setFontSize(FONTS.SIZES.TINY);
    setTextColor(pdf, COLORS.MUTED);
    pdf.text(
      `Page ${page} of ${pageCount}`,
      PAGE.WIDTH - PAGE.MARGIN_RIGHT,
      PAGE.HEIGHT - 10,
      { align: "right" }
    );
  }
}

// ============================================================================
// MAIN RENDER FUNCTION
// ============================================================================

/**
 * Render the invoice PDF (accounting-style document).
 * @param pdf - jsPDF instance to render to
 * @param normalized - Normalized invoice data (normalizeInvoiceForPrint)
 * @param options - Rendering options
 */
export async function renderInvoicePdf(
  pdf: jsPDF,
  normalized: NormalizedInvoice,
  options: InvoicePdfRenderOptions = {}
): Promise<jsPDF> {
  const { includeNotes = true } = options;

  const ctx: RenderContext = { pdf, y: PAGE.MARGIN_TOP };

  await renderHeader(ctx, normalized);
  renderMeta(ctx, normalized);
  renderParties(ctx, normalized);
  renderLineItems(ctx, normalized);
  renderTotals(ctx, normalized);
  if (includeNotes) {
    renderNotes(ctx, normalized);
  }
  renderPageNumbers(pdf);

  return pdf;
}
