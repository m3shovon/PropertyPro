import {
  ExpenseCategory,
  InvoiceType,
  PaymentStatus,
  PaymentType,
  TransactionType,
} from "@/types";

export const MIXED_TRANSACTION_CATEGORY = "mixed";

/** Every source category that the unified transaction filter can emit. */
export const TRANSACTION_CATEGORY_FILTERS = Array.from(
  new Set<string>([
    ...Object.values(PaymentType),
    ...Object.values(InvoiceType),
    ...Object.values(ExpenseCategory),
    "refund",
    MIXED_TRANSACTION_CATEGORY,
  ]),
).sort((left, right) => left.localeCompare(right));

/** Treat user-entered search text literally, never as an executable regex. */
export function escapeTransactionSearch(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Actual cash represented by a Payment record.
 *
 * A canonical refund retains the original gross receipt on Payment and records
 * the corresponding outflow on PaymentRefund. Legacy REFUNDED rows without
 * that audit movement cannot safely be presented as cash.
 */
export function paymentTransactionCashAmount(input: {
  status: PaymentStatus | string;
  amount?: number;
  amountPaid?: number;
  hasCompletedRefund?: boolean;
}): number {
  const amount = Number.isFinite(Number(input.amount)) ? Number(input.amount) : 0;
  const amountPaid = Number.isFinite(Number(input.amountPaid))
    ? Number(input.amountPaid)
    : 0;

  if (input.status === PaymentStatus.PAID) {
    return Math.max(amountPaid, amount);
  }
  if (input.status === PaymentStatus.PARTIAL) {
    return Math.max(0, amountPaid);
  }
  if (
    input.status === PaymentStatus.REFUNDED &&
    input.hasCompletedRefund
  ) {
    return amountPaid > 0 ? amountPaid : Math.max(0, amount);
  }
  return 0;
}

/** Resolve the economic category behind an invoice-first Payment. */
export function normalizePaymentTransactionCategory(
  paymentType: PaymentType | string | null | undefined,
  invoiceCategories: Array<string | null | undefined>,
): string {
  const categories = Array.from(
    new Set(invoiceCategories.filter((value): value is string => Boolean(value))),
  );
  if (categories.length === 1) return categories[0];
  if (categories.length > 1) return MIXED_TRANSACTION_CATEGORY;
  return paymentType || PaymentType.OTHER;
}

export function signedTransactionAmount(
  type: TransactionType | string,
  amount: number,
): number {
  const normalized = Number.isFinite(Number(amount)) ? Math.abs(Number(amount)) : 0;
  return type === TransactionType.EXPENSE || type === TransactionType.CREDIT
    ? -normalized
    : normalized;
}

export function buildTransactionSort(
  sortBy: "date" | "amount",
  sortOrder: "asc" | "desc",
): Record<string, 1 | -1> {
  const direction = sortOrder === "asc" ? 1 : -1;
  return {
    [sortBy === "amount" ? "_txAmount" : "_txDate"]: direction,
    _txSourceType: 1,
    _id: direction,
  };
}

export interface ParsedTransactionQuery {
  page: number;
  limit: number;
  search?: string;
  type?: TransactionType;
  category?: string;
  propertyId?: string;
  startDate?: Date;
  endDate?: Date;
  sortBy: "date" | "amount";
  sortOrder: "asc" | "desc";
  paymentRecordsView: boolean;
}

export type TransactionQueryParseResult =
  | { success: true; data: ParsedTransactionQuery }
  | { success: false; error: string };

function parsePositiveInteger(
  raw: string | null,
  label: string,
  fallback: number,
): { success: true; value: number } | { success: false; error: string } {
  if (raw === null || raw === "") return { success: true, value: fallback };
  if (!/^\d+$/.test(raw)) {
    return { success: false, error: `${label} must be a positive integer` };
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { success: false, error: `${label} must be a positive integer` };
  }
  return { success: true, value };
}

function parseDateBoundary(
  raw: string | null,
  label: string,
  endOfDay: boolean,
): { success: true; value?: Date } | { success: false; error: string } {
  if (!raw) return { success: true };
  const value = new Date(raw);
  if (Number.isNaN(value.getTime())) {
    return { success: false, error: `${label} must be a valid date` };
  }
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    value.setUTCHours(23, 59, 59, 999);
  }
  return { success: true, value };
}

export function parseTransactionQuery(
  searchParams: URLSearchParams,
): TransactionQueryParseResult {
  const parsedPage = parsePositiveInteger(searchParams.get("page"), "page", 1);
  if (!parsedPage.success) return parsedPage;
  const parsedLimit = parsePositiveInteger(
    searchParams.get("limit"),
    "limit",
    12,
  );
  if (!parsedLimit.success) return parsedLimit;

  const search = (searchParams.get("search") || "").trim();
  if (search.length > 100) {
    return { success: false, error: "search must be 100 characters or fewer" };
  }

  const typeParam = searchParams.get("type");
  const rawType = typeParam === "all" ? null : typeParam;
  if (
    rawType &&
    !Object.values(TransactionType).includes(rawType as TransactionType)
  ) {
    return { success: false, error: "type is not supported" };
  }

  const categoryParam = searchParams.get("category");
  const category = categoryParam === "all" ? null : categoryParam;
  if (category && !TRANSACTION_CATEGORY_FILTERS.includes(category)) {
    return { success: false, error: "category is not supported" };
  }

  const propertyId = searchParams.get("propertyId");
  if (propertyId && !/^[a-f\d]{24}$/i.test(propertyId)) {
    return { success: false, error: "propertyId must be a valid ObjectId" };
  }

  const parsedStart = parseDateBoundary(
    searchParams.get("startDate"),
    "startDate",
    false,
  );
  if (!parsedStart.success) return parsedStart;
  const parsedEnd = parseDateBoundary(
    searchParams.get("endDate"),
    "endDate",
    true,
  );
  if (!parsedEnd.success) return parsedEnd;
  if (
    parsedStart.value &&
    parsedEnd.value &&
    parsedStart.value > parsedEnd.value
  ) {
    return { success: false, error: "startDate must be on or before endDate" };
  }

  const rawSortBy = searchParams.get("sortBy") || "date";
  if (rawSortBy !== "date" && rawSortBy !== "amount") {
    return { success: false, error: "sortBy must be date or amount" };
  }
  const rawSortOrder = searchParams.get("sortOrder") || "desc";
  if (rawSortOrder !== "asc" && rawSortOrder !== "desc") {
    return { success: false, error: "sortOrder must be asc or desc" };
  }

  const view = searchParams.get("view");
  if (view && view !== "payments") {
    return { success: false, error: "view is not supported" };
  }

  return {
    success: true,
    data: {
      page: parsedPage.value,
      limit: Math.min(parsedLimit.value, 100),
      search: search || undefined,
      type: (rawType as TransactionType | null) || undefined,
      category: category || undefined,
      propertyId: propertyId || undefined,
      startDate: parsedStart.value,
      endDate: parsedEnd.value,
      sortBy: rawSortBy,
      sortOrder: rawSortOrder,
      paymentRecordsView: view === "payments",
    },
  };
}
