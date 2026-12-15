import { InvoiceStatus } from "@/types";

// Unpaid (payable) invoice statuses in the v2.3 invoice-centric model. "scheduled"
// is not yet issued and "paid"/"cancelled" carry no balance, so a tenant's
// outstanding dues are exactly issued + partial + overdue. Single source of truth
// shared by the tenant dashboard, payment summary, and Pay Rent surfaces.
export const UNPAID_INVOICE_STATUSES: InvoiceStatus[] = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
];

export interface InvoiceCompanyInfo {
  name: string;
  address: string;
  phone: string;
  email: string;
  website?: string;
  logo?: string;
  [key: string]: unknown;
}

export interface InvoiceAddress {
  street?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;
  line1?: string;
  line2?: string;
  [key: string]: unknown;
}

export interface InvoicePartyInfo {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  name?: string;
  companyName?: string;
  [key: string]: unknown;
}

export interface InvoicePropertyInfo {
  name?: string;
  address?: InvoiceAddress | string;
  unit?: string;
  units?: Array<{
    _id?: unknown;
    unitNumber?: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface InvoiceLineItemInfo {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  amount?: number;
  type?: string;
  dueDate?: Date | null;
  metadata?: Record<string, unknown>;
}

export interface InvoiceStatusMeta {
  value: string;
  label: string;
  badgeColor: string;
  badgeBackground: string;
  textColor: string;
  pdfFillColor: [number, number, number];
}

export interface InvoiceTotalsInfo {
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  shippingAmount: number;
  adjustmentsAmount: number;
  total: number;
  amountPaid: number;
  balanceDue: number;
}

export interface NormalizedInvoice {
  _id?: string;
  invoiceNumber: string;
  issueDate: Date;
  dueDate: Date;
  status: string;
  statusMeta: InvoiceStatusMeta;
  companyInfo: InvoiceCompanyInfo;
  tenant: InvoicePartyInfo;
  property: InvoicePropertyInfo;
  unitNumber?: string;
  lineItems: InvoiceLineItemInfo[];
  totals: InvoiceTotalsInfo;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  discountAmount: number;
  shippingAmount: number;
  adjustmentsAmount: number;
  notes: string;
  metadata?: Record<string, unknown>;
  tenantId?: InvoicePartyInfo;
  propertyId?: InvoicePropertyInfo;
  leaseId?: Record<string, unknown>;
  raw?: unknown;
  currencyCode?: string;
}

export interface NormalizeInvoiceOptions {
  companyInfo?: Partial<InvoiceCompanyInfo>;
  defaultNotes?: string;
  fallbackStatus?: InvoiceStatus | string;
  currencyCode?: string;
}

// Last-resort fallback when branding settings are missing entirely.
// Deliberately minimal: no fake address/phone/email — an unset field should
// render blank on the invoice, never placeholder data that looks real.
export const DEFAULT_COMPANY_INFO: InvoiceCompanyInfo = {
  name: "PropertyPro",
  address: "",
  phone: "",
  email: "",
};

export const DEFAULT_INVOICE_NOTES =
  "We appreciate your business. Should you need us to add VAT or extra notes let us know!";

export function getInvoicePdfFileName(value: unknown): string {
  const safeToken = String(value || "invoice")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 100);

  return `invoice-${safeToken || "invoice"}.pdf`;
}

const STATUS_META_MAP: Record<string, InvoiceStatusMeta> = {
  paid: {
    value: "paid",
    label: "Paid",
    badgeBackground: "#dcfce7",
    badgeColor: "#166534",
    textColor: "#166534",
    pdfFillColor: [16, 185, 129],
  },
  partial: {
    value: "partial",
    label: "Partially Paid",
    badgeBackground: "#fef3c7",
    badgeColor: "#b45309",
    textColor: "#b45309",
    pdfFillColor: [234, 179, 8],
  },
  overdue: {
    value: "overdue",
    label: "Overdue",
    badgeBackground: "#fee2e2",
    badgeColor: "#991b1b",
    textColor: "#991b1b",
    pdfFillColor: [239, 68, 68],
  },
  cancelled: {
    value: "cancelled",
    label: "Cancelled",
    badgeBackground: "#e5e7eb",
    badgeColor: "#374151",
    textColor: "#374151",
    pdfFillColor: [156, 163, 175],
  },
  scheduled: {
    value: "scheduled",
    label: "Scheduled",
    badgeBackground: "#dbeafe",
    badgeColor: "#1d4ed8",
    textColor: "#1d4ed8",
    pdfFillColor: [59, 130, 246],
  },
  issued: {
    value: "issued",
    label: "Issued",
    badgeBackground: "#dbeafe",
    badgeColor: "#1d4ed8",
    textColor: "#1d4ed8",
    pdfFillColor: [59, 130, 246],
  },
};

function toNumber(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function roundCurrency(value: number): number {
  // Round to 2 decimal places; avoid -0 representation
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function parseDate(value: unknown): Date {
  if (value instanceof Date) {
    return value;
  }

  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }

  return new Date();
}

function ensureCompanyInfo(
  invoiceCompanyInfo?: Partial<InvoiceCompanyInfo>,
  overrideCompanyInfo?: Partial<InvoiceCompanyInfo>
): InvoiceCompanyInfo {
  return {
    ...DEFAULT_COMPANY_INFO,
    ...invoiceCompanyInfo,
    ...overrideCompanyInfo,
  };
}

function ensureParty(party: unknown): InvoicePartyInfo {
  if (!party || typeof party !== "object") {
    return {};
  }

  const source = party as Record<string, unknown>;
  const nestedUser = source["userId"];
  const fromNested =
    nestedUser && typeof nestedUser === "object"
      ? ensureParty(nestedUser)
      : undefined;

  const firstName =
    typeof source.firstName === "string"
      ? source.firstName
      : typeof source["first_name"] === "string"
      ? (source["first_name"] as string)
      : fromNested?.firstName;

  const lastName =
    typeof source.lastName === "string"
      ? source.lastName
      : typeof source["last_name"] === "string"
      ? (source["last_name"] as string)
      : fromNested?.lastName;

  const email =
    typeof source.email === "string"
      ? source.email
      : typeof source["contactEmail"] === "string"
      ? (source["contactEmail"] as string)
      : fromNested?.email;

  const phone =
    typeof source.phone === "string"
      ? source.phone
      : typeof source["contactPhone"] === "string"
      ? (source["contactPhone"] as string)
      : fromNested?.phone;

  const name =
    typeof source.name === "string"
      ? source.name
      : typeof source["fullName"] === "string"
      ? (source["fullName"] as string)
      : fromNested?.name;

  return {
    ...fromNested,
    ...source,
    firstName,
    lastName,
    email,
    phone,
    name,
  } as InvoicePartyInfo;
}

function ensureProperty(property: unknown): InvoicePropertyInfo {
  if (!property || typeof property !== "object") {
    return {};
  }

  const source = property as Record<string, unknown>;
  const address = source.address ?? source["propertyAddress"];

  return {
    ...source,
    name:
      typeof source.name === "string"
        ? source.name
        : typeof source["propertyName"] === "string"
        ? (source["propertyName"] as string)
        : undefined,
    address: address as InvoiceAddress | string | undefined,
  } as InvoicePropertyInfo;
}

/**
 * Flatten a property address (object or free-form string) into one line.
 * Shared so the on-screen invoice and the PDF never drift apart.
 */
export function formatInvoicePropertyAddress(address: unknown): string {
  if (!address) return "";
  if (typeof address === "string") return address.trim();
  if (typeof address !== "object") return "";

  const source = address as Record<string, unknown>;
  return [
    source.street,
    source.city,
    source.state,
    source.zipCode,
    source.country,
  ]
    .filter((part) => typeof part === "string" && part.trim().length > 0)
    .join(", ");
}

/**
 * The "Bill To" property line: property name, the unit when the invoice
 * resolves to one (multi-unit properties), then the street address —
 * e.g. `Emthunzini Housing Project — Unit B-204 — Emthunzini, Bulawayo`.
 * Single-unit properties never resolve a unit number, so they keep the
 * plain `name — address` form.
 */
export function formatInvoicePropertyLine(
  property: InvoicePropertyInfo | null | undefined,
  unitNumber?: string,
): string {
  const name =
    typeof property?.name === "string" ? property.name.trim() : "";
  const address = formatInvoicePropertyAddress(property?.address);
  const unit = normalizeUnitNumber(unitNumber);
  const unitLabel = unit
    ? /^unit\b/i.test(unit)
      ? unit
      : `Unit ${unit}`
    : "";

  return [name, unitLabel, address].filter(Boolean).join(" — ");
}

function normalizeUnitNumber(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function extractUnitNumber(value: unknown): string | undefined {
  if (typeof value === "string") return normalizeUnitNumber(value);
  if (!value || typeof value !== "object") return undefined;

  const source = value as Record<string, unknown>;
  return normalizeUnitNumber(
    source.unitNumber ?? source["unit_number"] ?? source.number,
  );
}

function normalizeComparableId(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string" || typeof value === "number") {
    const normalized = String(value).trim();
    return normalized || undefined;
  }
  if (typeof value === "object") {
    const source = value as Record<string, unknown>;
    const stringified = (value as { toString?: () => string }).toString?.();
    if (stringified && stringified !== "[object Object]") {
      return stringified;
    }
    if (source._id !== undefined && source._id !== value) {
      return normalizeComparableId(source._id);
    }
  }
  return undefined;
}

/**
 * Resolve the invoice's human-readable embedded Property unit. Never use the
 * property name or a raw ObjectId as a unit fallback: a Unit column is shown
 * only when the invoice carries an explicit unit number or its unitId matches
 * one of the populated property's embedded units.
 */
export function getInvoiceUnitNumber(invoice: unknown): string | undefined {
  if (!invoice || typeof invoice !== "object") return undefined;

  const source = invoice as Record<string, unknown>;
  const propertySource =
    source.propertyId && typeof source.propertyId === "object"
      ? (source.propertyId as Record<string, unknown>)
      : source.property && typeof source.property === "object"
        ? (source.property as Record<string, unknown>)
        : undefined;
  const leaseSource =
    source.leaseId && typeof source.leaseId === "object"
      ? (source.leaseId as Record<string, unknown>)
      : undefined;
  const metadata =
    source.metadata && typeof source.metadata === "object"
      ? (source.metadata as Record<string, unknown>)
      : undefined;

  const explicit =
    normalizeUnitNumber(source.unitNumber) ??
    extractUnitNumber(source.unit) ??
    (source.unitId && typeof source.unitId === "object"
      ? extractUnitNumber(source.unitId)
      : undefined) ??
    normalizeUnitNumber(metadata?.unitNumber) ??
    extractUnitNumber(leaseSource?.unit) ??
    normalizeUnitNumber(leaseSource?.unitNumber) ??
    normalizeUnitNumber(propertySource?.unit);
  if (explicit) return explicit;

  const unitId = normalizeComparableId(
    source.unitId ?? leaseSource?.unitId,
  );
  const units = Array.isArray(propertySource?.units)
    ? propertySource.units
    : [];
  if (!unitId || units.length === 0) return undefined;

  const matchedUnit = units.find(
    (unit) =>
      unit &&
      typeof unit === "object" &&
      normalizeComparableId((unit as Record<string, unknown>)._id) === unitId,
  );

  return extractUnitNumber(matchedUnit);
}

function normalizeLineItems(items: unknown[]): InvoiceLineItemInfo[] {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }

  return items.map((item) => {
    if (!item || typeof item !== "object") {
      return {
        description: "Item",
        quantity: 1,
        unitPrice: 0,
        total: 0,
        amount: 0,
      };
    }

    const source = item as Record<string, unknown>;
    const quantityRaw = source.quantity ?? 1;
    const quantity = toNumber(quantityRaw, 1) || 1;
    const unitPriceExplicit = source.unitPrice ?? source["unit_price"];
    const amountRaw = source.amount ?? source["total"];
    const amount = toNumber(amountRaw, 0);
    const unitPriceUnrounded = toNumber(
      unitPriceExplicit,
      quantity > 0 ? amount / quantity : amount
    );
    const unitPrice = roundCurrency(unitPriceUnrounded);
    const totalUnrounded =
      amount !== 0 ? amount : unitPriceUnrounded * quantity;
    const total = roundCurrency(totalUnrounded);

    const dueDate =
      source.dueDate || source["due_date"] || source["due"] || undefined;

    return {
      description:
        typeof source.description === "string"
          ? source.description
          : typeof source["name"] === "string"
          ? (source["name"] as string)
          : "Item",
      quantity,
      unitPrice,
      total,
      amount: total,
      type:
        typeof source.type === "string"
          ? source.type
          : typeof source["category"] === "string"
          ? (source["category"] as string)
          : undefined,
      dueDate: dueDate ? parseDate(dueDate) : null,
      metadata: source,
    };
  });
}

interface InvoiceStatusInput {
  status?: string;
  balanceRemaining?: number;
  amountPaid?: number;
  totalAmount?: number;
  issueDate?: Date | string | null;
  dueDate?: Date | string | null;
}

/**
 * Database predicate equivalent of `computeEffectiveInvoiceStatus(...) ===
 * overdue`. Read paths use this instead of trusting a stored status that may
 * not have been persisted since the due date passed.
 */
export function buildEffectiveOverdueInvoiceFilter(now: Date = new Date()) {
  return {
    status: { $ne: InvoiceStatus.CANCELLED },
    balanceRemaining: { $gt: 0 },
    dueDate: { $lt: now },
  };
}

/** Aggregation-expression form of the effective overdue predicate. */
export function buildEffectiveOverdueInvoiceExpression(now: Date = new Date()) {
  return {
    $and: [
      { $ne: ["$status", InvoiceStatus.CANCELLED] },
      { $gt: [{ $ifNull: ["$balanceRemaining", 0] }, 0] },
      { $lt: ["$dueDate", now] },
    ],
  };
}

/**
 * Computes the status an invoice should have *right now* without persisting.
 * Mirrors the transitions in Invoice.updateStatus + pre-save middleware so
 * read paths can surface an accurate status even when nothing has saved the
 * invoice since the due date passed.
 *
 * CANCELLED and PAID are terminal and never transition.
 */
export function computeEffectiveInvoiceStatus(
  invoice: InvoiceStatusInput,
  now: Date = new Date()
): string {
  const status = (invoice.status || "").toString().toLowerCase();
  if (status === InvoiceStatus.CANCELLED) return InvoiceStatus.CANCELLED;

  const totalAmount = Number(invoice.totalAmount ?? 0);
  const amountPaid = Number(invoice.amountPaid ?? 0);
  const balanceRemaining = Number(
    invoice.balanceRemaining ?? totalAmount - amountPaid
  );

  if (balanceRemaining <= 0 && totalAmount > 0) return InvoiceStatus.PAID;

  const dueDate = invoice.dueDate ? new Date(invoice.dueDate) : null;
  const issueDate = invoice.issueDate ? new Date(invoice.issueDate) : null;

  if (dueDate && now > dueDate) return InvoiceStatus.OVERDUE;
  if (amountPaid > 0) return InvoiceStatus.PARTIAL;
  if (issueDate && now >= issueDate) return InvoiceStatus.ISSUED;

  return status || InvoiceStatus.SCHEDULED;
}

/**
 * Returns a shallow copy of the invoice-shaped object with `status` replaced
 * by the effective status. Safe on lean docs, hydrated docs, or plain objects.
 */
export function withEffectiveInvoiceStatus<T extends InvoiceStatusInput>(
  invoice: T,
  now: Date = new Date()
): T & { status: string } {
  const effective = computeEffectiveInvoiceStatus(invoice, now);
  return { ...invoice, status: effective };
}

export function getInvoiceStatusMeta(status?: string): InvoiceStatusMeta {
  const normalized = (status || "issued").toString().toLowerCase();
  const fromMap = STATUS_META_MAP[normalized];

  if (fromMap) {
    return { ...fromMap };
  }

  if (Object.values(InvoiceStatus).includes(normalized as InvoiceStatus)) {
    const fallback = STATUS_META_MAP[normalized] ?? STATUS_META_MAP.issued;
    return { ...fallback };
  }

  return { ...STATUS_META_MAP.issued };
}

export function normalizeInvoiceForPrint(
  invoice: unknown,
  options?: NormalizeInvoiceOptions
): NormalizedInvoice {
  const source = (invoice ?? {}) as Record<string, unknown>;

  const effectiveStatus = computeEffectiveInvoiceStatus({
    status:
      (source.status as string | undefined) || options?.fallbackStatus,
    totalAmount: toNumber(source.totalAmount, 0),
    amountPaid: toNumber(source.amountPaid ?? source["paid"], 0),
    balanceRemaining:
      source.balanceRemaining === undefined && source["balance"] === undefined
        ? undefined
        : toNumber(source.balanceRemaining ?? source["balance"], 0),
    issueDate: (source.issueDate ?? source["issuedAt"] ?? source["createdAt"]) as
      | Date
      | string
      | null
      | undefined,
    dueDate: (source.dueDate ?? source["due"]) as
      | Date
      | string
      | null
      | undefined,
  });
  const statusMeta = getInvoiceStatusMeta(effectiveStatus);

  const issueDate = parseDate(
    source.issueDate ?? source["issuedAt"] ?? source["createdAt"]
  );
  const dueDate = parseDate(source.dueDate ?? source["due"] ?? issueDate);

  const lineItems = normalizeLineItems(
    (source.lineItems as unknown[]) ||
      (source["items"] as unknown[]) ||
      (source["line_items"] as unknown[]) ||
      []
  );

  // Calculate subtotal from line items
  const subtotalFromLines = lineItems.reduce(
    (acc, item) => acc + item.total,
    0
  );
  const subtotalRaw = toNumber(source.subtotal, subtotalFromLines);

  // Extract financial components
  const taxAmountRaw = toNumber(
    source.taxAmount ?? source["tax"] ?? source["tax_total"],
    0
  );
  const discountAmountRaw = toNumber(
    source["discountAmount"] ?? source["discount"] ?? source["discount_total"],
    0
  );
  const shippingAmountRaw = toNumber(
    source["shippingAmount"] ?? source["shipping"] ?? source["shipping_total"],
    0
  );
  const adjustmentsAmountRaw = toNumber(
    source["adjustmentsAmount"] ??
      source["adjustment"] ??
      source["adjustments"] ??
      0,
    0
  );

  // Normalize signs and apply currency rounding for display/consistency
  const subtotal = roundCurrency(subtotalRaw);
  const taxAmount = roundCurrency(taxAmountRaw);
  const shippingAmount = roundCurrency(shippingAmountRaw);
  const discountAmount = roundCurrency(Math.abs(discountAmountRaw)); // discounts reduce total
  const adjustmentsAmount = roundCurrency(adjustmentsAmountRaw); // signed (+charge, -credit)

  // Calculate display total using correct accounting formula
  // Total = Subtotal + Tax + Shipping - Discount + Adjustments
  const computedDisplayTotal = roundCurrency(
    Math.max(
      0,
      subtotal + taxAmount + shippingAmount - discountAmount + adjustmentsAmount
    )
  );

  // Persisted total from source (DB) if present, fall back to computed display total
  const totalAmount = roundCurrency(
    toNumber(source.totalAmount, computedDisplayTotal)
  );

  // Calculate payment status
  const amountPaidRaw = toNumber(source.amountPaid ?? source["paid"], 0);
  const amountPaid = roundCurrency(amountPaidRaw);
  const balanceRemaining = roundCurrency(
    Math.max(
      0,
      toNumber(
        source.balanceRemaining ?? source["balance"] ?? totalAmount - amountPaid,
        totalAmount - amountPaid
      )
    )
  );

  const companyInfoSource = source["companyInfo"] as
    | Partial<InvoiceCompanyInfo>
    | undefined;
  const companyInfo = ensureCompanyInfo(
    companyInfoSource,
    options?.companyInfo
  );

  const tenant = ensureParty(
    source.tenantId ?? source["tenant"] ?? source["customer"]
  );
  const property = ensureProperty(
    source.propertyId ?? source["property"] ?? source["unit"]
  );
  const unitNumber = getInvoiceUnitNumber(source);

  const notesSource =
    typeof source.notes === "string" && source.notes.trim().length > 0
      ? (source.notes as string)
      : options?.defaultNotes ?? DEFAULT_INVOICE_NOTES;

  const derivedCurrencyCode = (
    (source["currency"] as string | undefined) || options?.currencyCode
  )?.toString();

  const normalized: NormalizedInvoice = {
    _id:
      typeof source._id === "string"
        ? source._id
        : typeof source._id === "object" && source._id !== null
        ? (source._id as { toString?: () => string }).toString?.()
        : undefined,
    invoiceNumber:
      (source.invoiceNumber as string | undefined) ??
      (source["number"] as string | undefined) ??
      (source._id as string | undefined) ??
      "Invoice",
    issueDate,
    dueDate,
    status: statusMeta.value,
    statusMeta,
    companyInfo,
    tenant,
    property,
    unitNumber,
    lineItems,
    totals: {
      // Display-ready, consistently rounded financial breakdown
      subtotal,
      taxAmount,
      discountAmount,
      shippingAmount,
      adjustmentsAmount,
      // The persisted invoice total/balance are the accounting source of
      // truth. Recomputing from legacy or rounded line items can make the PDF
      // disagree with the on-screen invoice and finance reports.
      total: totalAmount,
      amountPaid,
      balanceDue: balanceRemaining,
    },
    subtotal,
    taxAmount,
    totalAmount,
    amountPaid,
    balanceRemaining,
    discountAmount,
    shippingAmount,
    adjustmentsAmount,
    notes: notesSource,
    metadata:
      (source.metadata as Record<string, unknown> | undefined) || undefined,
    tenantId: tenant,
    propertyId: property,
    leaseId:
      (source.leaseId as Record<string, unknown> | undefined) || undefined,
    raw: invoice,
    currencyCode: derivedCurrencyCode,
  };

  return normalized;
}
