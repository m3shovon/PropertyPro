/**
 * PropertyPro - Tenant Payment Summary API
 * API endpoint for tenant payment summary and statistics
 */

export const dynamic = "force-dynamic";

import { NextRequest } from "next/server";
import { Payment, Invoice } from "@/models";
import { PaymentStatus, InvoiceStatus } from "@/types";
import { UNPAID_INVOICE_STATUSES } from "@/lib/invoice/invoice-shared";
import { tenantScopeIds } from "@/lib/tenant-utils";
import { Types } from "mongoose";
import {
  AuthenticatedAccessUser,
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";

// ============================================================================
// GET /api/tenant/payments/summary - Get tenant payment summary
// ============================================================================

export const GET = withPermissionAndDB("payment_portal")(
  async (user: AuthenticatedAccessUser, request: NextRequest, context?: { tenantIdentityIds?: Types.ObjectId[] }) => {
    try {
      const now = new Date();
      // Use an exclusive next-year boundary so every instant on Dec 31 counts.
      const currentYear = now.getFullYear();
      const yearStart = new Date(currentYear, 0, 1);
      const nextYearStart = new Date(currentYear + 1, 0, 1);

      const possibleTenantIds = tenantScopeIds(
        context?.tenantIdentityIds,
        user.id
      );

      const tenantMatchQuery = { tenantId: { $in: possibleTenantIds } };

      const receivedStatusValues = [PaymentStatus.PAID, PaymentStatus.PARTIAL];

      const isReceived = (status: string | undefined | null) =>
        status
          ? receivedStatusValues.includes(status as PaymentStatus)
          : false;
      const receivedAmount = (payment: {
        status?: string;
        amount?: number;
        amountPaid?: number;
      }) => {
        const amountPaid = Number(payment.amountPaid ?? 0);
        if (payment.status === PaymentStatus.PARTIAL) return amountPaid;
        // Legacy completed receipts may predate amountPaid. Only fall back when
        // it is absent/zero; never inflate a real partial settlement to amount.
        return amountPaid > 0 ? amountPaid : Number(payment.amount ?? 0);
      };

      // Outstanding dues are derived from unpaid invoices (the canonical charge
      // in v2.3) — Payment docs only record money received, never obligations.
      const unpaidInvoices = await Invoice.find({
        ...tenantMatchQuery,
        status: { $in: UNPAID_INVOICE_STATUSES },
        deletedAt: null,
      })
        .select("status balanceRemaining dueDate")
        .lean();

      // An invoice is overdue if its stored status says so OR it is simply past
      // due — the OVERDUE status flip is a background job, so relying on status
      // alone understates overdue and disagrees with the date-based badge the
      // Pay Rent card shows for the same invoice.
      const isInvoiceOverdue = (inv: (typeof unpaidInvoices)[number]) =>
        inv.status === InvoiceStatus.OVERDUE ||
        (!!inv.dueDate && new Date(inv.dueDate) < now);
      const overdueInvoices = unpaidInvoices.filter(isInvoiceOverdue);
      const pendingInvoices = unpaidInvoices.filter(
        (inv) => !isInvoiceOverdue(inv)
      );
      const sumBalance = (invs: typeof unpaidInvoices) =>
        invs.reduce((sum, inv) => sum + (inv.balanceRemaining || 0), 0);
      const invoiceOverdueTotal = sumBalance(overdueInvoices);
      const invoicePendingTotal = sumBalance(pendingInvoices);
      const invoiceOutstandingTotal = invoiceOverdueTotal + invoicePendingTotal;

      // One bounded read supplies every receipt statistic below. The previous
      // implementation queried the database once per trend month and mixed
      // createdAt with paidDate, making totals slow and semantically unstable.
      const allPayments = await Payment.find({
        ...tenantMatchQuery,
        deletedAt: null,
      })
        .select("status type amount amountPaid paidDate dueDate createdAt")
        .lean();
      const receivedPayments = allPayments.filter((payment) =>
        isReceived(payment.status)
      );
      const receiptDate = (payment: (typeof allPayments)[number]) =>
        new Date(payment.paidDate ?? payment.createdAt);
      const yearPayments = receivedPayments.filter((payment) => {
        const date = receiptDate(payment);
        return date >= yearStart && date < nextYearStart;
      });

      // Calculate total paid this year
      const totalPaid = yearPayments.reduce(
        (sum, payment) => sum + receivedAmount(payment),
        0
      );

      // Total outstanding = balance remaining across all unpaid invoices.
      const totalOutstanding = invoiceOutstandingTotal;

      // Next payment due = the soonest-due unpaid invoice. Include already-overdue
      // invoices (a tenant who owes only overdue balances should still see a next
      // payment, not "N/A"); a negative daysUntilDue signals it is past due.
      const today = now;
      const nextInvoice = unpaidInvoices
        .filter((inv) => inv.dueDate)
        .sort(
          (a, b) =>
            new Date(a.dueDate as Date).getTime() -
            new Date(b.dueDate as Date).getTime()
        )[0];

      let nextPaymentDue = null;
      if (nextInvoice) {
        const dueDate = new Date(nextInvoice.dueDate as Date);
        const daysUntilDue = Math.ceil(
          (dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24)
        );

        nextPaymentDue = {
          amount: nextInvoice.balanceRemaining ?? 0,
          dueDate: nextInvoice.dueDate,
          daysUntilDue,
        };
      }

      // Calculate on-time payment rate
      const onTimePayments = receivedPayments.filter((payment) => {
        if (!payment.dueDate) return false;
        const paidDate = receiptDate(payment);
        const dueDate = new Date(payment.dueDate);
        return paidDate <= dueDate;
      });

      const onTimePaymentRate =
        receivedPayments.length > 0
          ? (onTimePayments.length / receivedPayments.length) * 100
          : 0;

      // Calculate monthly statistics
      const currentMonth = new Date().getMonth();
      const monthStart = new Date(currentYear, currentMonth, 1);
      const nextMonthStart = new Date(currentYear, currentMonth + 1, 1);

      const monthlyPayments = yearPayments.filter(
        (payment) => {
          const date = receiptDate(payment);
          return date >= monthStart && date < nextMonthStart;
        }
      );

      const paymentsThisMonth = monthlyPayments.length;

      // Calculate average payment amount
      const averagePaymentAmount =
        receivedPayments.length > 0
          ? receivedPayments.reduce(
              (sum, payment) => sum + receivedAmount(payment),
              0
            ) / receivedPayments.length
          : 0;

      // Get payment trends for last 6 months
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

      const recentPayments = receivedPayments.filter(
        (payment) => receiptDate(payment) >= sixMonthsAgo
      );

      // Group by month
      const monthlyTotals = new Map();
      recentPayments.forEach((payment) => {
        const paidDate = receiptDate(payment);
        const monthKey = `${paidDate.getFullYear()}-${String(
          paidDate.getMonth() + 1
        ).padStart(2, "0")}`;

        if (!monthlyTotals.has(monthKey)) {
          monthlyTotals.set(monthKey, { month: monthKey, total: 0, count: 0 });
        }

        const monthData = monthlyTotals.get(monthKey);
        monthData.total += receivedAmount(payment);
        monthData.count += 1;
      });

      const paymentTrends = Array.from(monthlyTotals.values()).sort((a, b) =>
        a.month.localeCompare(b.month)
      );

      const monthlyAverage =
        paymentTrends.length > 0
          ? paymentTrends.reduce((sum, month) => sum + month.total, 0) /
            paymentTrends.length
          : 0;

      // Calculate average payment time (days after due date)
      const paymentTimes = receivedPayments
        .filter((payment) => payment.dueDate)
        .map((payment) => {
          const paidDate = receiptDate(payment);
          const dueDate = new Date(payment.dueDate);
          return Math.ceil(
            (paidDate.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)
          );
        });

      const averagePaymentTime =
        paymentTimes.length > 0
          ? paymentTimes.reduce((sum, days) => sum + days, 0) /
            paymentTimes.length
          : 0;

      // Get payment trends (last 12 months) from the same receipt set instead of
      // twelve sequential database queries.
      const monthlyTrends: Array<{
        month: string;
        amount: number;
        count: number;
      }> = [];
      for (let i = 11; i >= 0; i--) {
        const trendStart = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const trendEnd = new Date(
          trendStart.getFullYear(),
          trendStart.getMonth() + 1,
          1
        );
        const monthPayments = receivedPayments.filter((payment) => {
          const date = receiptDate(payment);
          return date >= trendStart && date < trendEnd;
        });
        const monthTotal = monthPayments.reduce(
          (sum, payment) => sum + receivedAmount(payment),
          0
        );

        monthlyTrends.push({
          month: `${trendStart.getFullYear()}-${String(
            trendStart.getMonth() + 1
          ).padStart(2, "0")}`,
          amount: monthTotal,
          count: monthPayments.length,
        });
      }

      const typeTotals = new Map<string, { total: number; count: number }>();
      for (const payment of receivedPayments) {
        const key = String(payment.type ?? "other");
        const current = typeTotals.get(key) ?? { total: 0, count: 0 };
        current.total += receivedAmount(payment);
        current.count += 1;
        typeTotals.set(key, current);
      }
      const paymentTypes = Array.from(typeTotals, ([_id, value]) => ({
        _id,
        total: value.total,
        count: value.count,
      }));

      const summary = {
        totalPaid,
        totalPending: invoicePendingTotal,
        totalOverdue: invoiceOverdueTotal,
        totalOutstanding,
        paymentsThisMonth,
        paymentsThisYear: yearPayments.length,
        averagePaymentAmount,
        onTimePaymentRate,
        nextPaymentDue,
        averagePaymentTime,
        paymentTrends: {
          last6Months: paymentTrends,
          monthlyAverage,
        },
        monthlyTrends, // Keep for backward compatibility
        paymentTypes,
        // totalPayments/paidPayments count Payment docs (money actually
        // received); pendingInvoices/overdueInvoices count Invoice docs
        // (obligations). They are different entities with no 1:1
        // relationship — do not sum them as if they partition one total.
        statistics: {
          totalPayments: receivedPayments.length,
          paidPayments: receivedPayments.filter(
            (payment) => payment.status === PaymentStatus.PAID
          ).length,
          pendingInvoices: pendingInvoices.length,
          overdueInvoices: overdueInvoices.length,
        },
      };

      return createSuccessResponse(summary);
    } catch (error) {
      return handleApiError(error, "Failed to fetch payment summary");
    }
  }
);
