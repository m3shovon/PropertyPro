/**
 * PropertyPro - Revenue Service
 *
 * Read-only revenue aggregation under the invoice-first contract:
 *   - Invoice is the charge. Receivables/outstanding come from open invoice
 *     balances, never from pending Payment documents (those are in-flight
 *     gateway attempts or legacy obligations, not money owed).
 *   - Payment is money received. Collected figures sum what was actually
 *     paid (amountPaid), so partial receipts and refunds are not inflated.
 */

import { Types } from "mongoose";
import { Payment, Invoice } from "@/models";
import { InvoiceStatus, InvoiceType } from "@/types";
import {
  financeMoney,
  getSecurityDepositInvoiceIds,
  RECEIVED_REVENUE_PAYMENT_STATUSES,
  revenueReceivedAmountExpression,
} from "@/lib/finance/revenue-receipts";

export interface RevenueSummary {
  totalRevenue: number;
  totalCollected: number;
  totalOutstanding: number;
  monthToDate: number;
  yearToDate: number;
  collectionRate: number;
  count: number;
}

export interface RevenueByCategory {
  category: string;
  amount: number;
  count: number;
  percentage: number;
}

export interface RevenueByProperty {
  propertyId: string;
  propertyName: string;
  revenue: number;
  collected: number;
  outstanding: number;
  collectionRate: number;
}

export interface MonthlyRevenue {
  year: number;
  month: number;
  revenue: number;
  collected: number;
  count: number;
}

/** Statuses that mean an invoice still has money owed on it. */
const OPEN_INVOICE_STATUSES = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
];

export class RevenueService {
  /**
   * Get revenue summary stats
   */
  async getRevenueSummary(propertyId?: string): Promise<RevenueSummary> {
    const baseMatch: Record<string, unknown> = { deletedAt: null };
    if (propertyId) {
      baseMatch.propertyId = new Types.ObjectId(propertyId);
    }
    const depositInvoiceIds = await getSecurityDepositInvoiceIds(propertyId);
    const receivedAmountExpr =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const positiveRevenueStage = {
      $match: { $expr: { $gt: [receivedAmountExpr, 0] } },
    };

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);

    const receivedMatch = {
      ...baseMatch,
      status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
    };

    const [collected, outstanding, mtd, ytd, totalCount] = await Promise.all([
      Payment.aggregate([
        { $match: receivedMatch },
        positiveRevenueStage,
        { $group: { _id: null, total: { $sum: receivedAmountExpr } } },
      ]),
      // Receivables are open invoice balances, not pending payments.
      Invoice.aggregate([
        {
          $match: {
            ...baseMatch,
            status: { $in: OPEN_INVOICE_STATUSES },
            category: { $ne: InvoiceType.SECURITY_DEPOSIT },
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: { $ifNull: ["$balanceRemaining", 0] } },
          },
        },
      ]),
      Payment.aggregate([
        { $match: { ...receivedMatch, paidDate: { $gte: startOfMonth } } },
        positiveRevenueStage,
        { $group: { _id: null, total: { $sum: receivedAmountExpr } } },
      ]),
      Payment.aggregate([
        { $match: { ...receivedMatch, paidDate: { $gte: startOfYear } } },
        positiveRevenueStage,
        { $group: { _id: null, total: { $sum: receivedAmountExpr } } },
      ]),
      Payment.aggregate([
        { $match: receivedMatch },
        positiveRevenueStage,
        { $count: "count" },
      ]),
    ]);

    const totalCollected = financeMoney(collected[0]?.total);
    const totalOutstanding = financeMoney(outstanding[0]?.total);
    const totalRevenue = financeMoney(totalCollected + totalOutstanding);
    const collectionRate =
      totalRevenue > 0 ? (totalCollected / totalRevenue) * 100 : 0;

    return {
      totalRevenue,
      totalCollected,
      totalOutstanding,
      monthToDate: financeMoney(mtd[0]?.total),
      yearToDate: financeMoney(ytd[0]?.total),
      collectionRate: Math.round(collectionRate * 100) / 100,
      count: totalCount[0]?.count || 0,
    };
  }

  /**
   * Get collected revenue breakdown by category (rent, late fee, deposit, etc.)
   */
  async getRevenueByCategory(
    startDate?: Date,
    endDate?: Date,
    propertyId?: string,
  ): Promise<RevenueByCategory[]> {
    const depositInvoiceIds = await getSecurityDepositInvoiceIds(propertyId);
    const receivedAmountExpr =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const match: Record<string, unknown> = {
      deletedAt: null,
      status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
    };
    if (propertyId) match.propertyId = new Types.ObjectId(propertyId);
    if (startDate || endDate) {
      const paidDate: Record<string, Date> = {};
      if (startDate) paidDate.$gte = startDate;
      if (endDate) paidDate.$lte = endDate;
      match.paidDate = paidDate;
    }

    const result = await Payment.aggregate([
      { $match: match },
      { $match: { $expr: { $gt: [receivedAmountExpr, 0] } } },
      {
        $group: {
          _id: "$type",
          amount: { $sum: receivedAmountExpr },
          count: { $sum: 1 },
        },
      },
      { $sort: { amount: -1 } },
    ]);

    const totalAmount = result.reduce((sum, r) => sum + r.amount, 0);

    return result.map((r) => ({
      category: r._id,
      amount: financeMoney(r.amount),
      count: r.count,
      percentage:
        totalAmount > 0
          ? Math.round((r.amount / totalAmount) * 10000) / 100
          : 0,
    }));
  }

  /**
   * Get revenue by property: money received (payments) plus open invoice
   * balances (receivables), merged per property.
   */
  async getRevenueByProperty(
    startDate?: Date,
    endDate?: Date,
  ): Promise<RevenueByProperty[]> {
    const depositInvoiceIds = await getSecurityDepositInvoiceIds();
    const receivedAmountExpr =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const collectedMatch: Record<string, unknown> = {
      deletedAt: null,
      status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
      propertyId: { $exists: true, $ne: null },
    };
    if (startDate || endDate) {
      const paidDate: Record<string, Date> = {};
      if (startDate) paidDate.$gte = startDate;
      if (endDate) paidDate.$lte = endDate;
      collectedMatch.paidDate = paidDate;
    }

    const outstandingMatch: Record<string, unknown> = {
      deletedAt: null,
      status: { $in: OPEN_INVOICE_STATUSES },
      category: { $ne: InvoiceType.SECURITY_DEPOSIT },
      propertyId: { $exists: true, $ne: null },
    };
    if (startDate || endDate) {
      const dueDate: Record<string, Date> = {};
      if (startDate) dueDate.$gte = startDate;
      if (endDate) dueDate.$lte = endDate;
      outstandingMatch.dueDate = dueDate;
    }

    const [collectedRows, outstandingRows] = await Promise.all([
      Payment.aggregate([
        { $match: collectedMatch },
        { $match: { $expr: { $gt: [receivedAmountExpr, 0] } } },
        {
          $group: {
            _id: "$propertyId",
            collected: { $sum: receivedAmountExpr },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: outstandingMatch },
        {
          $group: {
            _id: "$propertyId",
            outstanding: { $sum: { $ifNull: ["$balanceRemaining", 0] } },
          },
        },
      ]),
    ]);

    const byProperty = new Map<
      string,
      { collected: number; outstanding: number }
    >();
    for (const row of collectedRows) {
      byProperty.set(String(row._id), {
        collected: row.collected,
        outstanding: 0,
      });
    }
    for (const row of outstandingRows) {
      const entry = byProperty.get(String(row._id)) ?? {
        collected: 0,
        outstanding: 0,
      };
      entry.outstanding = row.outstanding;
      byProperty.set(String(row._id), entry);
    }

    const propertyIds = [...byProperty.keys()].map(
      (id) => new Types.ObjectId(id),
    );
    const { Property } = await import("@/models");
    const properties = await Property.find({ _id: { $in: propertyIds } })
      .select("name")
      .lean();
    const nameById = new Map(
      properties.map((property) => [String(property._id), property.name]),
    );

    return [...byProperty.entries()]
      .map(([id, totals]) => {
        const collected = financeMoney(totals.collected);
        const outstanding = financeMoney(totals.outstanding);
        const revenue = financeMoney(collected + outstanding);
        return {
          propertyId: id,
          propertyName: nameById.get(id) ?? "Unknown property",
          revenue,
          collected,
          outstanding,
          collectionRate:
            revenue > 0 ? Math.round((collected / revenue) * 10000) / 100 : 0,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);
  }

  /**
   * Get monthly revenue trends: `revenue` is the amount invoiced for the
   * month (by due date), `collected` is the money received in it (by paid
   * date), `count` is the number of receipts.
   */
  async getMonthlyRevenue(
    months: number = 12,
    propertyId?: string,
  ): Promise<MonthlyRevenue[]> {
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - months);

    const depositInvoiceIds = await getSecurityDepositInvoiceIds(propertyId);
    const receivedAmountExpr =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const collectedMatch: Record<string, unknown> = {
      deletedAt: null,
      status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
      paidDate: { $gte: startDate },
    };
    const billedMatch: Record<string, unknown> = {
      deletedAt: null,
      status: { $ne: InvoiceStatus.CANCELLED },
      category: { $ne: InvoiceType.SECURITY_DEPOSIT },
      dueDate: { $gte: startDate },
    };
    if (propertyId) {
      collectedMatch.propertyId = new Types.ObjectId(propertyId);
      billedMatch.propertyId = new Types.ObjectId(propertyId);
    }

    const [collectedRows, billedRows] = await Promise.all([
      Payment.aggregate([
        { $match: collectedMatch },
        { $match: { $expr: { $gt: [receivedAmountExpr, 0] } } },
        {
          $group: {
            _id: {
              year: { $year: "$paidDate" },
              month: { $month: "$paidDate" },
            },
            collected: { $sum: receivedAmountExpr },
            count: { $sum: 1 },
          },
        },
      ]),
      Invoice.aggregate([
        { $match: billedMatch },
        {
          $group: {
            _id: {
              year: { $year: "$dueDate" },
              month: { $month: "$dueDate" },
            },
            billed: { $sum: { $ifNull: ["$totalAmount", 0] } },
          },
        },
      ]),
    ]);

    const byMonth = new Map<string, MonthlyRevenue>();
    const entryFor = (year: number, month: number): MonthlyRevenue => {
      const key = `${year}-${month}`;
      let entry = byMonth.get(key);
      if (!entry) {
        entry = { year, month, revenue: 0, collected: 0, count: 0 };
        byMonth.set(key, entry);
      }
      return entry;
    };
    for (const row of billedRows) {
      const entry = entryFor(row._id.year, row._id.month);
      entry.revenue = financeMoney(row.billed);
    }
    for (const row of collectedRows) {
      const entry = entryFor(row._id.year, row._id.month);
      entry.collected = financeMoney(row.collected);
      entry.count = row.count;
    }

    return [...byMonth.values()].sort(
      (a, b) => a.year - b.year || a.month - b.month,
    );
  }
}

export const revenueService = new RevenueService();
