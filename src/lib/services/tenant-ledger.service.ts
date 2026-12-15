/**
 * PropertyPro - Tenant Ledger Service
 * Service for generating comprehensive tenant ledgers with running balances
 */

import { Types } from "mongoose";
import { Invoice, Payment } from "@/models";
import { InvoiceStatus, PaymentStatus } from "@/types";

export interface LedgerEntry {
  id: string;
  date: Date;
  type: "debit" | "credit";
  category:
    | "rent"
    | "security_deposit"
    | "late_fee"
    | "utility"
    | "maintenance"
    | "payment"
    | "other";
  description: string;
  reference: string; // Invoice number or payment reference
  debitAmount: number;
  creditAmount: number;
  runningBalance: number;
  relatedId: string; // Invoice or Payment ID
  status: string;
}

export interface LedgerSummary {
  tenantId: string;
  tenantName: string;
  propertyName: string;
  leaseId?: string;
  periodStart: Date;
  periodEnd: Date;

  // Financial Summary
  openingBalance: number; // Net balance carried in from before periodStart
  totalDebits: number;
  totalCredits: number;
  currentBalance: number;

  // Breakdown by Category
  breakdown: {
    rent: { debits: number; credits: number };
    securityDeposit: { debits: number; credits: number };
    lateFees: { debits: number; credits: number };
    utilities: { debits: number; credits: number };
    maintenance: { debits: number; credits: number };
    other: { debits: number; credits: number };
  };

  // Status Counts
  statusCounts: {
    paidInvoices: number;
    unpaidInvoices: number;
    overdueInvoices: number;
    totalPayments: number;
  };
}

export interface LedgerReport {
  summary: LedgerSummary;
  entries: LedgerEntry[];
  pagination?: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

/**
 * A charge counts toward what the tenant owes only once issued. SCHEDULED
 * invoices are future billing (a lease activation pre-creates the whole term)
 * and CANCELLED invoices are voided charges — neither is money owed today.
 */
function countsAsCharge(status: string): boolean {
  return (
    status !== InvoiceStatus.CANCELLED && status !== InvoiceStatus.SCHEDULED
  );
}

export class TenantLedgerService {
  /**
   * Generate comprehensive tenant ledger
   */
  async generateTenantLedger(
    tenantId: string,
    options: {
      leaseId?: string;
      startDate?: Date;
      endDate?: Date;
      page?: number;
      limit?: number;
      includeZeroBalanceEntries?: boolean;
    } = {}
  ): Promise<LedgerReport> {
    const {
      leaseId,
      startDate = new Date(new Date().getFullYear(), 0, 1), // Start of current year
      endDate = new Date(),
      page = 1,
      limit = 100,
      includeZeroBalanceEntries = true,
    } = options;

    // Build filter for invoices and payments
    const filter: any = {
      tenantId: new Types.ObjectId(tenantId),
      createdAt: { $gte: startDate, $lte: endDate },
    };

    if (leaseId) {
      filter.leaseId = new Types.ObjectId(leaseId);
    }

    // Get all invoices and payments for the period
    const [invoices, payments] = await Promise.all([
      Invoice.find(filter)
        .populate("tenantId", "firstName lastName")
        .populate("propertyId", "name")
        .sort({ createdAt: 1 })
        .lean(),
      Payment.find(filter)
        .populate("tenantId", "firstName lastName")
        .populate("propertyId", "name")
        .sort({ createdAt: 1 })
        .lean(),
    ]);

    // Opening balance: net of all activity BEFORE the window. Without this the
    // running balance and currentBalance would restart from 0 each window and
    // ignore any arrears/credit carried in — misreporting what the tenant owes.
    const openingBalance = await this.calculateOpeningBalance(
      tenantId,
      leaseId,
      startDate
    );

    // Convert to ledger entries
    const entries = await this.convertToLedgerEntries(invoices, payments);

    // Calculate running balances, seeded with the opening balance
    this.calculateRunningBalances(entries, openingBalance);

    // Filter out zero balance entries if requested
    const filteredEntries = includeZeroBalanceEntries
      ? entries
      : entries.filter(
          (entry) => entry.debitAmount > 0 || entry.creditAmount > 0
        );

    // Apply pagination
    const startIndex = (page - 1) * limit;
    const paginatedEntries = filteredEntries.slice(
      startIndex,
      startIndex + limit
    );

    // Generate summary
    const summary = this.generateLedgerSummary(
      tenantId,
      invoices,
      payments,
      startDate,
      endDate,
      leaseId,
      openingBalance
    );

    return {
      summary,
      entries: paginatedEntries,
      pagination: {
        page,
        limit,
        total: filteredEntries.length,
        pages: Math.ceil(filteredEntries.length / limit),
      },
    };
  }

  /**
   * Net balance (debits - credits) of all activity strictly BEFORE `before`.
   * Uses the same rules as the windowed entries: cancelled invoices are voided
   * (excluded), and only PAID/PARTIAL payments credit their amountPaid.
   */
  private async calculateOpeningBalance(
    tenantId: string,
    leaseId: string | undefined,
    before: Date
  ): Promise<number> {
    const filter: any = {
      tenantId: new Types.ObjectId(tenantId),
      createdAt: { $lt: before },
    };
    if (leaseId) {
      filter.leaseId = new Types.ObjectId(leaseId);
    }

    const [invoices, payments] = await Promise.all([
      Invoice.find(filter).select("status lineItems").lean(),
      Payment.find(filter).select("status amountPaid").lean(),
    ]);

    let debits = 0;
    for (const invoice of invoices as any[]) {
      if (!countsAsCharge(invoice.status)) continue;
      for (const lineItem of invoice.lineItems || []) {
        debits += lineItem.amount || 0;
      }
    }

    let credits = 0;
    for (const payment of payments as any[]) {
      if (
        payment.status === PaymentStatus.PAID ||
        payment.status === PaymentStatus.PARTIAL
      ) {
        credits += payment.amountPaid || 0;
      }
    }

    return debits - credits;
  }

  /**
   * Convert invoices and payments to ledger entries
   */
  private async convertToLedgerEntries(
    invoices: any[],
    payments: any[]
  ): Promise<LedgerEntry[]> {
    const entries: LedgerEntry[] = [];

    // Add invoice entries (debits). Skip cancelled invoices (voided charges,
    // e.g. future rent cancelled when a lease is terminated) and scheduled
    // ones (not yet issued) — neither counts as an amount owed.
    for (const invoice of invoices) {
      if (!countsAsCharge(invoice.status)) continue;
      for (const lineItem of invoice.lineItems) {
        entries.push({
          id: `invoice-${invoice._id}-${lineItem.type}`,
          date: invoice.issueDate,
          type: "debit",
          category: this.mapInvoiceTypeToCategory(lineItem.type),
          description: lineItem.description,
          reference: invoice.invoiceNumber,
          debitAmount: lineItem.amount,
          creditAmount: 0,
          runningBalance: 0, // Will be calculated later
          relatedId: invoice._id.toString(),
          status: invoice.status,
        });
      }
    }

    // Add payment entries (credits). Only money actually received reduces the
    // balance: credit `amountPaid` (captures partials) for PAID/PARTIAL only.
    // Pending/cancelled/failed/refunded payments credit nothing.
    for (const payment of payments) {
      const isRealMoney =
        payment.status === PaymentStatus.PAID ||
        payment.status === PaymentStatus.PARTIAL;
      const credited = isRealMoney ? payment.amountPaid || 0 : 0;
      entries.push({
        id: `payment-${payment._id}`,
        date: payment.paidDate || payment.createdAt,
        type: "credit",
        category: "payment",
        description:
          payment.description || `Payment - ${payment.paymentMethod}`,
        reference: `PAY-${payment._id.toString().slice(-6).toUpperCase()}`,
        debitAmount: 0,
        creditAmount: credited,
        runningBalance: 0, // Will be calculated later
        relatedId: payment._id.toString(),
        status: payment.status,
      });
    }

    // Sort by date
    entries.sort((a, b) => a.date.getTime() - b.date.getTime());

    return entries;
  }

  /**
   * Calculate running balances for ledger entries
   */
  private calculateRunningBalances(
    entries: LedgerEntry[],
    openingBalance = 0
  ): void {
    let runningBalance = openingBalance;

    for (const entry of entries) {
      if (entry.type === "debit") {
        runningBalance += entry.debitAmount;
      } else {
        runningBalance -= entry.creditAmount;
      }
      entry.runningBalance = Math.round(runningBalance * 100) / 100;
    }
  }

  /**
   * Generate ledger summary
   */
  private generateLedgerSummary(
    tenantId: string,
    invoices: any[],
    payments: any[],
    startDate: Date,
    endDate: Date,
    leaseId?: string,
    openingBalance = 0
  ): LedgerSummary {
    // Calculate totals. Debits exclude cancelled (voided) and scheduled
    // (not yet issued) invoices; credits count only money actually received
    // (amountPaid for PAID/PARTIAL), so currentBalance reconciles with
    // sum(invoice.balanceRemaining) over issued charges.
    const totalDebits = invoices
      .filter((invoice) => countsAsCharge(invoice.status))
      .reduce(
        (sum, invoice) =>
          sum +
          invoice.lineItems.reduce(
            (itemSum: number, item: any) => itemSum + item.amount,
            0
          ),
        0
      );

    const totalCredits = payments.reduce((sum, payment) => {
      const isRealMoney =
        payment.status === PaymentStatus.PAID ||
        payment.status === PaymentStatus.PARTIAL;
      return sum + (isRealMoney ? payment.amountPaid || 0 : 0);
    }, 0);
    // True balance as of periodEnd = what was carried in + this window's net.
    const currentBalance = openingBalance + totalDebits - totalCredits;

    // Calculate breakdown by category
    const breakdown = {
      rent: { debits: 0, credits: 0 },
      securityDeposit: { debits: 0, credits: 0 },
      lateFees: { debits: 0, credits: 0 },
      utilities: { debits: 0, credits: 0 },
      maintenance: { debits: 0, credits: 0 },
      other: { debits: 0, credits: 0 },
    };

    // Sum debits by category (exclude cancelled/voided and scheduled invoices)
    for (const invoice of invoices) {
      if (!countsAsCharge(invoice.status)) continue;
      for (const lineItem of invoice.lineItems) {
        const category = this.mapInvoiceTypeToCategory(lineItem.type);
        if (breakdown[category as keyof typeof breakdown]) {
          breakdown[category as keyof typeof breakdown].debits +=
            lineItem.amount;
        }
      }
    }

    // All payments are credits (simplified - could be more granular)
    breakdown.rent.credits = totalCredits; // Simplified allocation

    // Calculate status counts
    const statusCounts = {
      paidInvoices: invoices.filter((inv) => inv.status === InvoiceStatus.PAID)
        .length,
      unpaidInvoices: invoices.filter(
        (inv) =>
          inv.status === InvoiceStatus.ISSUED ||
          inv.status === InvoiceStatus.PARTIAL
      ).length,
      overdueInvoices: invoices.filter(
        (inv) => inv.status === InvoiceStatus.OVERDUE
      ).length,
      totalPayments: payments.length,
    };

    // Get tenant and property names
    const tenantName =
      invoices.length > 0
        ? `${invoices[0].tenantId.firstName} ${invoices[0].tenantId.lastName}`
        : payments.length > 0
        ? `${payments[0].tenantId.firstName} ${payments[0].tenantId.lastName}`
        : "Unknown Tenant";

    const propertyName =
      invoices.length > 0
        ? invoices[0].propertyId.name
        : payments.length > 0
        ? payments[0].propertyId.name
        : "Unknown Property";

    return {
      tenantId,
      tenantName,
      propertyName,
      leaseId,
      periodStart: startDate,
      periodEnd: endDate,
      openingBalance,
      totalDebits,
      totalCredits,
      currentBalance,
      breakdown,
      statusCounts,
    };
  }

  /**
   * Map invoice type to ledger category
   */
  private mapInvoiceTypeToCategory(
    invoiceType: string
  ): LedgerEntry["category"] {
    const mapping: Record<string, LedgerEntry["category"]> = {
      rent: "rent",
      security_deposit: "security_deposit",
      late_fee: "late_fee",
      utility: "utility",
      maintenance: "maintenance",
    };

    return mapping[invoiceType] || "other";
  }

  /**
   * Export ledger to CSV format
   */
  async exportLedgerToCSV(
    tenantId: string,
    options: {
      leaseId?: string;
      startDate?: Date;
      endDate?: Date;
    } = {}
  ): Promise<string> {
    const ledger = await this.generateTenantLedger(tenantId, {
      ...options,
      limit: 10000, // Get all entries for export
    });

    const headers = [
      "Date",
      "Type",
      "Category",
      "Description",
      "Reference",
      "Debit Amount",
      "Credit Amount",
      "Running Balance",
      "Status",
    ];

    const rows = ledger.entries.map((entry) => [
      entry.date.toLocaleDateString(),
      entry.type,
      entry.category,
      entry.description,
      entry.reference,
      entry.debitAmount.toFixed(2),
      entry.creditAmount.toFixed(2),
      entry.runningBalance.toFixed(2),
      entry.status,
    ]);

    // Convert to CSV
    const csvContent = [
      headers.join(","),
      ...rows.map((row) => row.map((cell) => `"${cell}"`).join(",")),
    ].join("\n");

    return csvContent;
  }

  /**
   * Get current tenant balance
   */
  async getCurrentBalance(
    tenantId: string,
    leaseId?: string
  ): Promise<{
    currentBalance: number;
    totalOutstanding: number;
    overdueAmount: number;
    lastPaymentDate?: Date;
    lastPaymentAmount?: number;
  }> {
    const filter: any = { tenantId: new Types.ObjectId(tenantId) };
    if (leaseId) filter.leaseId = new Types.ObjectId(leaseId);

    // Get outstanding invoices. Cancelled charges are voided and scheduled
    // ones are not yet issued — only issued charges are outstanding money.
    const outstandingInvoices = await Invoice.find({
      ...filter,
      status: {
        $nin: [InvoiceStatus.CANCELLED, InvoiceStatus.SCHEDULED],
      },
      balanceRemaining: { $gt: 0 },
    });

    // Get recent payment
    const recentPayment = await Payment.findOne({
      ...filter,
      status: PaymentStatus.PAID,
    }).sort({ paidDate: -1 });

    const totalOutstanding = outstandingInvoices.reduce(
      (sum, inv) => sum + inv.balanceRemaining,
      0
    );

    const overdueAmount = outstandingInvoices
      .filter((inv) => inv.status === InvoiceStatus.OVERDUE)
      .reduce((sum, inv) => sum + inv.balanceRemaining, 0);

    return {
      currentBalance: totalOutstanding,
      totalOutstanding,
      overdueAmount,
      lastPaymentDate: recentPayment?.paidDate,
      lastPaymentAmount: recentPayment?.amount,
    };
  }
}

export const tenantLedgerService = new TenantLedgerService();
