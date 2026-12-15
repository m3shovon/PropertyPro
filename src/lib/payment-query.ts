/**
 * PropertyPro - Shared payment query definition
 *
 * GET /api/payments (the list) and GET /api/payments/summary (the stat cards)
 * must select the SAME payments, or the cards contradict the table under them.
 * Both build their filter here.
 *
 * CRITICAL: PaymentSchema.pre(/^find/) injects `deletedAt: null` for find()
 * queries, but aggregation pipelines DO NOT run that middleware. So the filter
 * below sets `deletedAt: null` explicitly — an aggregate() that forgets it will
 * happily count soft-deleted payments the list never shows.
 */

import { PaymentStatus } from "@/types";

export interface PaymentFilterInput {
  status?: string | null;
  type?: string | null;
  propertyId?: string | null;
  tenantId?: string | null;
  /**
   * Scope to a single lease. Callers were already passing `?leaseId=` to
   * /api/payments, but the route never read it — so a per-lease payment view
   * silently rendered the first page of the ENTIRE account's payments.
   */
  leaseId?: string | null;
  paymentMethod?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

/** Tenants may only ever see their own payments. */
export interface PaymentViewer {
  id: string;
  isTenant?: boolean;
}

/**
 * "Overdue" is a view, not a single stored status: a payment is outstanding if
 * it is unpaid in any of these states. Kept here so the list and the summary
 * cannot drift on what "overdue" means.
 */
export const OUTSTANDING_STATUSES = [
  PaymentStatus.OVERDUE,
  PaymentStatus.PENDING,
  PaymentStatus.FAILED,
  PaymentStatus.PARTIAL,
];

export function buildPaymentQuery(
  filters: PaymentFilterInput,
  viewer: PaymentViewer
): Record<string, unknown> {
  const query: Record<string, unknown> = {
    // Explicit: aggregation pipelines skip the soft-delete find middleware.
    deletedAt: null,
  };

  if (viewer.isTenant) {
    query.tenantId = viewer.id;
  }

  const {
    status,
    type,
    propertyId,
    tenantId,
    leaseId,
    paymentMethod,
    startDate,
    endDate,
  } = filters;

  // A tenant may scope to one of THEIR leases; query.tenantId above still
  // confines them, so this cannot be used to read another tenant's lease.
  if (leaseId) query.leaseId = leaseId;

  if (status && status !== "all") {
    query.status =
      status === PaymentStatus.OVERDUE
        ? { $in: OUTSTANDING_STATUSES }
        : status;
  }

  if (type && type !== "all") query.type = type;
  if (paymentMethod && paymentMethod !== "all") query.paymentMethod = paymentMethod;

  // A tenant cannot widen their own scope by passing these.
  if (propertyId && !viewer.isTenant) query.propertyId = propertyId;
  if (tenantId && !viewer.isTenant) query.tenantId = tenantId;

  if (startDate || endDate) {
    const createdAt: Record<string, Date> = {};
    if (startDate) createdAt.$gte = new Date(startDate);
    if (endDate) createdAt.$lte = new Date(endDate);
    query.createdAt = createdAt;
  }

  return query;
}

export interface PaymentSummary {
  total: number;
  paid: number;
  pending: number;
  failed: number;
  overdue: number;
  partial: number;
  /** Sum of `amount` over every matched payment (what was billed). */
  totalAmount: number;
  /** Sum of `amountPaid` — money actually received. Not the same as totalAmount. */
  collectedAmount: number;
  /** Billed amount still outstanding across unpaid statuses. */
  outstandingAmount: number;
  averageAmount: number;
  /**
   * Unpaid AND past its dueDate. This is the count the overdue cards mean —
   * distinct from `overdue`, which only counts the literal OVERDUE status
   * (a payment can be PENDING and past due if the status cron hasn't run).
   */
  pastDueCount: number;
  pastDueAmount: number;
}

export const EMPTY_PAYMENT_SUMMARY: PaymentSummary = {
  total: 0,
  paid: 0,
  pending: 0,
  failed: 0,
  overdue: 0,
  partial: 0,
  totalAmount: 0,
  collectedAmount: 0,
  outstandingAmount: 0,
  averageAmount: 0,
  pastDueCount: 0,
  pastDueAmount: 0,
};
