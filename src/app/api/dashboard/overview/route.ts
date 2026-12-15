/**
 * PropertyPro - Portfolio Dashboard Overview API
 * Aggregates cross-domain metrics for the manager/owner dashboard
 */

import {
  createSuccessResponse,
  handleApiError,
  withPermissionAndDB,
} from "@/lib/api-utils";
import {
  UserRole,
  LeaseStatus,
  PropertyStatus,
  ApplicationStatus,
  MaintenanceStatus,
  MaintenancePriority,
  PaymentStatus,
  InvoiceStatus,
  InvoiceType,
  ExpenseStatus,
  EventStatus,
  EventPriority,
  EventType,
} from "@/types";
import {
  Property,
  Lease,
  User,
  Application,
  MaintenanceRequest,
  Invoice,
  Payment,
  Expense,
  Event,
} from "@/models";
import {
  DashboardAlertSeverity,
  DashboardAlertType,
  DashboardOverviewResponse,
} from "@/types/dashboard";
import { buildEffectiveOverdueInvoiceFilter } from "@/lib/invoice/invoice-shared";
import {
  financeMoney,
  getSecurityDepositInvoiceIds,
  RECEIVED_REVENUE_PAYMENT_STATUSES,
  revenueReceivedAmountExpression,
} from "@/lib/finance/revenue-receipts";

export const dynamic = "force-dynamic";

const ALERT_COLOR_MAP = ["#0ea5e9", "#22c55e", "#f97316", "#ef4444", "#8b5cf6"];

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const DAY_LABEL_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const padNumber = (value: number) => String(value).padStart(2, "0");

const buildMonthKey = (year: number, month: number) =>
  `${year}-${padNumber(month)}`;

const buildDayKey = (year: number, month: number, day: number) =>
  `${year}-${padNumber(month)}-${padNumber(day)}`;

// Portfolio overview is landlord-facing only. profile_management is held by
// every role (including tenants), so the role restriction is what actually
// keeps a tenant from pulling company-wide financials; custom manager-level
// roles still resolve to isManager and pass.
export const GET = withPermissionAndDB("profile_management", {
  roles: [UserRole.ADMIN, UserRole.MANAGER],
})(async () => {
  try {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const startOfYear = new Date(now.getFullYear(), 0, 1);
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    const twelveMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const lastYear = now.getFullYear() - 1;
    const startOfLastYear = new Date(lastYear, 0, 1);
    const endOfLastYear = new Date(lastYear + 1, 0, 1);
    endOfLastYear.setMilliseconds(endOfLastYear.getMilliseconds() - 1);
    const thirtyDaysAgo = new Date(startOfToday);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
    const thirtyDaysFromNow = new Date(
      now.getTime() + 30 * 24 * 60 * 60 * 1000,
    );

    // -----------------------------------------------------------------------
    // Core portfolio information (properties, units, rent distribution)
    // -----------------------------------------------------------------------
    const properties = await Property.find({ deletedAt: null })
      .select("type totalUnits units rentAmount isMultiUnit")
      .lean();

    const totalProperties = properties.length;

    let totalUnits = 0;
    let occupiedUnits = 0;
    let totalRent = 0;
    let rentSampleCount = 0;

    const propertyTypeCounts: Record<string, number> = {};

    for (const property of properties) {
      const unitsCount = property?.isMultiUnit
        ? property?.units?.length || property?.totalUnits || 1
        : 1;

      totalUnits += unitsCount;

      propertyTypeCounts[property?.type ?? "unknown"] =
        (propertyTypeCounts[property?.type ?? "unknown"] || 0) + 1;

      if (property?.units?.length) {
        for (const unit of property.units) {
          if (unit?.status === PropertyStatus.OCCUPIED) {
            occupiedUnits += 1;
          }

          if (
            typeof unit?.rentAmount === "number" &&
            (unit?.rentAmount ?? 0) > 0
          ) {
            totalRent += unit.rentAmount;
            rentSampleCount += 1;
          }
        }
      }
      // Note: rentAmount is now only stored in units, no fallback to property-level
    }

    const averageRent = rentSampleCount > 0 ? totalRent / rentSampleCount : 0;

    // -----------------------------------------------------------------------
    // Lease and tenant metrics
    // -----------------------------------------------------------------------
    const [expiringLeasesCount, tenantStatusBuckets, pendingApplications] =
      await Promise.all([
        Lease.countDocuments({
          status: LeaseStatus.ACTIVE,
          endDate: { $gte: now, $lte: thirtyDaysFromNow },
          deletedAt: null,
        }),
        User.aggregate([
          {
            $match: {
              role: UserRole.TENANT,
              deletedAt: null,
            },
          },
          {
            $group: {
              _id: "$tenantStatus",
              count: { $sum: 1 },
            },
          },
        ]),
        Application.countDocuments({
          deletedAt: null,
          status: {
            $in: [ApplicationStatus.SUBMITTED, ApplicationStatus.UNDER_REVIEW],
          },
        }),
      ]);

    const tenantStatusMap = tenantStatusBuckets.reduce<Record<string, number>>(
      (acc, bucket) => {
        acc[bucket?._id || "unknown"] = bucket?.count ?? 0;
        return acc;
      },
      {},
    );

    const totalTenants = Object.values(tenantStatusMap).reduce(
      (sum, current) => sum + current,
      0,
    );
    const activeTenants = tenantStatusMap["active"] || 0;

    const occupancyRate =
      totalUnits > 0 ? (occupiedUnits / totalUnits) * 100 : 0;

    // -----------------------------------------------------------------------
    // Maintenance metrics
    // -----------------------------------------------------------------------
    const maintenanceBuckets = await MaintenanceRequest.aggregate([
      {
        $match: {
          deletedAt: null,
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          open: {
            $sum: {
              $cond: [
                {
                  $in: [
                    "$status",
                    [
                      MaintenanceStatus.SUBMITTED,
                      MaintenanceStatus.ASSIGNED,
                      MaintenanceStatus.IN_PROGRESS,
                    ],
                  ],
                },
                1,
                0,
              ],
            },
          },
          inProgress: {
            $sum: {
              $cond: [
                { $eq: ["$status", MaintenanceStatus.IN_PROGRESS] },
                1,
                0,
              ],
            },
          },
          completed: {
            $sum: {
              $cond: [{ $eq: ["$status", MaintenanceStatus.COMPLETED] }, 1, 0],
            },
          },
          urgent: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $eq: ["$priority", MaintenancePriority.EMERGENCY],
                    },
                    {
                      $in: [
                        "$status",
                        [
                          MaintenanceStatus.SUBMITTED,
                          MaintenanceStatus.ASSIGNED,
                          MaintenanceStatus.IN_PROGRESS,
                        ],
                      ],
                    },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const maintenanceStats = maintenanceBuckets[0] || {
      total: 0,
      open: 0,
      inProgress: 0,
      completed: 0,
      urgent: 0,
    };

    // -----------------------------------------------------------------------
    // Finance metrics: Invoice is the charge; Payment is received money.
    // -----------------------------------------------------------------------
    const depositInvoiceIds = await getSecurityDepositInvoiceIds();
    const receivedAmountExpression =
      revenueReceivedAmountExpression(depositInvoiceIds);
    const openInvoiceBalanceExpression = {
      $max: [
        {
          $ifNull: [
            "$balanceRemaining",
            {
              $subtract: [
                { $ifNull: ["$totalAmount", 0] },
                { $ifNull: ["$amountPaid", 0] },
              ],
            },
          ],
        },
        0,
      ],
    };
    const invoiceCollectedAmountExpression = {
      $cond: [
        { $eq: ["$status", InvoiceStatus.PAID] },
        {
          $max: [
            { $ifNull: ["$amountPaid", 0] },
            { $ifNull: ["$totalAmount", 0] },
          ],
        },
        { $ifNull: ["$amountPaid", 0] },
      ],
    };

    const invoiceReceivableStats = await Invoice.aggregate([
      {
        $match: {
          deletedAt: null,
          status: { $ne: InvoiceStatus.CANCELLED },
          category: { $ne: InvoiceType.SECURITY_DEPOSIT },
          dueDate: { $gte: startOfMonth, $lt: startOfNextMonth },
        },
      },
      {
        $group: {
          _id: null,
          collected: { $sum: invoiceCollectedAmountExpression },
          collectedCount: {
            $sum: {
              $cond: [{ $gt: [invoiceCollectedAmountExpression, 0] }, 1, 0],
            },
          },
          pending: {
            $sum: {
              $cond: [
                { $gte: ["$dueDate", now] },
                openInvoiceBalanceExpression,
                0,
              ],
            },
          },
          pendingCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ["$dueDate", now] },
                    { $gt: [openInvoiceBalanceExpression, 0] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          overdue: {
            $sum: {
              $cond: [
                { $lt: ["$dueDate", now] },
                openInvoiceBalanceExpression,
                0,
              ],
            },
          },
          overdueCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $lt: ["$dueDate", now] },
                    { $gt: [openInvoiceBalanceExpression, 0] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const receivables = invoiceReceivableStats[0] || {
      collected: 0,
      collectedCount: 0,
      pending: 0,
      pendingCount: 0,
      overdue: 0,
      overdueCount: 0,
    };
    const paymentSummary = {
      collected: financeMoney(receivables.collected),
      collectedCount: receivables.collectedCount || 0,
      pending: financeMoney(receivables.pending),
      pendingCount: receivables.pendingCount || 0,
      overdue: financeMoney(receivables.overdue),
      overdueCount: receivables.overdueCount || 0,
      totalDue: financeMoney(
        (receivables.collected || 0) +
          (receivables.pending || 0) +
          (receivables.overdue || 0),
      ),
    };

    const collectionRate =
      paymentSummary.totalDue > 0
        ? (paymentSummary.collected / paymentSummary.totalDue) * 100
        : 0;

    const monthlyRevenueAgg = await Payment.aggregate([
      {
        $match: {
          deletedAt: null,
          status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
          $expr: {
            $and: [
              {
                $gte: [{ $ifNull: ["$paidDate", "$dueDate"] }, startOfMonth],
              },
              {
                $lte: [{ $ifNull: ["$paidDate", "$dueDate"] }, now],
              },
              { $gt: [receivedAmountExpression, 0] },
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: receivedAmountExpression },
        },
      },
    ]);

    const yearlyRevenueAgg = await Payment.aggregate([
      {
        $match: {
          deletedAt: null,
          status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
          $expr: {
            $and: [
              {
                $gte: [{ $ifNull: ["$paidDate", "$dueDate"] }, startOfYear],
              },
              {
                $lte: [{ $ifNull: ["$paidDate", "$dueDate"] }, now],
              },
              { $gt: [receivedAmountExpression, 0] },
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: receivedAmountExpression },
        },
      },
    ]);

    const monthlyRevenue = financeMoney(monthlyRevenueAgg[0]?.total);
    const yearlyRevenue = financeMoney(yearlyRevenueAgg[0]?.total);

    const paidDateExpression = { $ifNull: ["$paidDate", "$dueDate"] };

    const [
      revenueByMonth,
      revenueByDay,
      revenueByMonthLastYear,
      expenseCostsByMonth,
      expenseCostsByDay,
      expenseCostsByMonthLastYear,
    ] = await Promise.all([
      Payment.aggregate([
        {
          $match: {
            deletedAt: null,
            status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
            $expr: {
              $and: [
                {
                  $gte: [paidDateExpression, twelveMonthsAgo],
                },
                {
                  $lte: [paidDateExpression, now],
                },
                { $gt: [receivedAmountExpression, 0] },
              ],
            },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: paidDateExpression },
              month: { $month: paidDateExpression },
            },
            total: { $sum: receivedAmountExpression },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
      Payment.aggregate([
        {
          $match: {
            deletedAt: null,
            status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
            $expr: {
              $and: [
                {
                  $gte: [paidDateExpression, thirtyDaysAgo],
                },
                {
                  $lte: [paidDateExpression, now],
                },
                { $gt: [receivedAmountExpression, 0] },
              ],
            },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: paidDateExpression },
              month: { $month: paidDateExpression },
              day: { $dayOfMonth: paidDateExpression },
            },
            total: { $sum: receivedAmountExpression },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 } },
      ]),
      Payment.aggregate([
        {
          $match: {
            deletedAt: null,
            status: { $in: RECEIVED_REVENUE_PAYMENT_STATUSES },
            $expr: {
              $and: [
                {
                  $gte: [paidDateExpression, startOfLastYear],
                },
                {
                  $lte: [paidDateExpression, endOfLastYear],
                },
                { $gt: [receivedAmountExpression, 0] },
              ],
            },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: paidDateExpression },
              month: { $month: paidDateExpression },
            },
            total: { $sum: receivedAmountExpression },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
      Expense.aggregate([
        {
          $match: {
            deletedAt: null,
            status: ExpenseStatus.PAID,
            date: { $gte: twelveMonthsAgo, $lte: now },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$date" },
              month: { $month: "$date" },
            },
            cost: { $sum: { $ifNull: ["$amount", 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
      Expense.aggregate([
        {
          $match: {
            deletedAt: null,
            status: ExpenseStatus.PAID,
            date: { $gte: thirtyDaysAgo, $lte: now },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$date" },
              month: { $month: "$date" },
              day: { $dayOfMonth: "$date" },
            },
            cost: { $sum: { $ifNull: ["$amount", 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 } },
      ]),
      Expense.aggregate([
        {
          $match: {
            deletedAt: null,
            status: ExpenseStatus.PAID,
            date: { $gte: startOfLastYear, $lte: endOfLastYear },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: "$date" },
              month: { $month: "$date" },
            },
            cost: { $sum: { $ifNull: ["$amount", 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ]),
    ]);

    const revenueByMonthMap = new Map<string, number>();
    for (const bucket of revenueByMonth) {
      const key = buildMonthKey(bucket._id.year, bucket._id.month);
      revenueByMonthMap.set(key, financeMoney(bucket.total));
    }

    const revenueByDayMap = new Map<string, number>();
    for (const bucket of revenueByDay) {
      const key = buildDayKey(
        bucket._id.year,
        bucket._id.month,
        bucket._id.day,
      );
      revenueByDayMap.set(key, financeMoney(bucket.total));
    }

    const revenueByMonthLastYearMap = new Map<string, number>();
    for (const bucket of revenueByMonthLastYear) {
      const key = buildMonthKey(bucket._id.year, bucket._id.month);
      revenueByMonthLastYearMap.set(key, financeMoney(bucket.total));
    }

    const expenseByMonthMap = new Map<
      string,
      { cost: number; count: number }
    >();
    for (const bucket of expenseCostsByMonth) {
      const key = buildMonthKey(bucket._id.year, bucket._id.month);
      expenseByMonthMap.set(key, { cost: bucket.cost, count: bucket.count });
    }

    const expenseByDayMap = new Map<string, { cost: number; count: number }>();
    for (const bucket of expenseCostsByDay) {
      const key = buildDayKey(
        bucket._id.year,
        bucket._id.month,
        bucket._id.day,
      );
      expenseByDayMap.set(key, { cost: bucket.cost, count: bucket.count });
    }

    const expenseByMonthLastYearMap = new Map<
      string,
      { cost: number; count: number }
    >();
    for (const bucket of expenseCostsByMonthLastYear) {
      const key = buildMonthKey(bucket._id.year, bucket._id.month);
      expenseByMonthLastYearMap.set(key, {
        cost: bucket.cost,
        count: bucket.count,
      });
    }

    const occupancyRounded = Math.round(occupancyRate * 10) / 10;
    const buildTrendPoint = (
      label: string,
      periodStart: Date,
      granularity: "day" | "month",
      totalRevenue: number,
      expenseEntry: { cost: number; count: number },
    ): DashboardOverviewResponse["trends"]["revenue"][number] => ({
      month: label,
      label,
      periodStart: periodStart.toISOString(),
      granularity,
      totalRevenue: financeMoney(totalRevenue),
      totalExpenses: financeMoney(expenseEntry.cost),
      maintenance: expenseEntry.count,
      occupancy: occupancyRounded,
    });

    const trendData12Months: DashboardOverviewResponse["trends"]["revenue"] =
      [];
    for (let i = 0; i < 12; i += 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
      const key = buildMonthKey(date.getFullYear(), date.getMonth() + 1);
      const revenue = revenueByMonthMap.get(key) || 0;
      const expenseEntry = expenseByMonthMap.get(key) || { cost: 0, count: 0 };

      trendData12Months.push(
        buildTrendPoint(
          MONTH_LABELS[date.getMonth()],
          date,
          "month",
          revenue,
          expenseEntry,
        ),
      );
    }

    const trendDataLastYear: DashboardOverviewResponse["trends"]["revenue"] =
      [];
    for (let monthIndex = 0; monthIndex < 12; monthIndex += 1) {
      const date = new Date(lastYear, monthIndex, 1);
      const key = buildMonthKey(lastYear, monthIndex + 1);
      const revenue = revenueByMonthLastYearMap.get(key) || 0;
      const expenseEntry = expenseByMonthLastYearMap.get(key) || {
        cost: 0,
        count: 0,
      };

      trendDataLastYear.push(
        buildTrendPoint(
          MONTH_LABELS[monthIndex],
          date,
          "month",
          revenue,
          expenseEntry,
        ),
      );
    }

    const trendData30Days: DashboardOverviewResponse["trends"]["revenue"] = [];
    for (let i = 0; i < 30; i += 1) {
      const date = new Date(thirtyDaysAgo);
      date.setDate(thirtyDaysAgo.getDate() + i);
      const key = buildDayKey(
        date.getFullYear(),
        date.getMonth() + 1,
        date.getDate(),
      );
      const revenue = revenueByDayMap.get(key) || 0;
      const expenseEntry = expenseByDayMap.get(key) || { cost: 0, count: 0 };

      trendData30Days.push(
        buildTrendPoint(
          DAY_LABEL_FORMATTER.format(date),
          date,
          "day",
          revenue,
          expenseEntry,
        ),
      );
    }

    const trendData7Days = trendData30Days.slice(-7);

    // -----------------------------------------------------------------------
    // Recent activity feed (payments, maintenance, leases)
    // -----------------------------------------------------------------------
    const [recentPayments, recentMaintenance, recentLeases] = await Promise.all(
      [
        Payment.find({
          deletedAt: null,
          status: { $in: [PaymentStatus.PAID, PaymentStatus.PARTIAL] },
        })
          .sort({ updatedAt: -1 })
          .limit(5)
          .select(
            "amount amountPaid status type paidDate dueDate updatedAt tenantId propertyId",
          )
          .populate([
            { path: "tenantId", select: "firstName lastName" },
            { path: "propertyId", select: "name" },
          ])
          .lean(),
        MaintenanceRequest.find({ deletedAt: null })
          .sort({ updatedAt: -1 })
          .limit(5)
          .select("title priority status updatedAt propertyId")
          .populate({ path: "propertyId", select: "name" })
          .lean(),
        Lease.find({ deletedAt: null })
          .sort({ updatedAt: -1 })
          .limit(5)
          .select("status startDate endDate updatedAt tenantId propertyId")
          .populate([
            { path: "tenantId", select: "firstName lastName" },
            { path: "propertyId", select: "name" },
          ])
          .lean(),
      ],
    );

    const formatName = (record?: unknown) => {
      if (!record) return "Unknown";
      if (typeof record === "string") return record;
      if (typeof record !== "object") return "Unknown";

      const namedRecord = record as {
        firstName?: string | null;
        lastName?: string | null;
        email?: string | null;
        name?: string | null;
      };

      const first = namedRecord.firstName || namedRecord.name || "";
      const last = namedRecord.lastName || "";
      return `${first} ${last}`.trim() || namedRecord.email || "Unknown";
    };

    const formatPropertyName = (record?: unknown) =>
      record && typeof record === "object" && "name" in record
        ? String((record as { name?: unknown }).name || "Portfolio")
        : "Portfolio";

    const activities: DashboardOverviewResponse["recentActivities"] = [
      ...recentPayments.map((payment) => {
        const tenantName = formatName(payment?.tenantId);
        const propertyName = formatPropertyName(payment?.propertyId);
        const paymentType = String(payment?.type || "rent").replace(/_/g, " ");
        const description = `${tenantName} paid ${paymentType} for ${propertyName}`;
        const timestamp =
          payment?.paidDate?.toISOString?.() ||
          payment?.updatedAt?.toISOString?.() ||
          new Date().toISOString();

        return {
          id: payment?._id?.toString() ?? "unknown",
          type: "payment" as const,
          description,
          timestamp,
          status: payment?.status,
          amount:
            payment?.status === PaymentStatus.PAID
              ? Math.max(payment?.amountPaid || 0, payment?.amount || 0)
              : payment?.amountPaid || 0,
          href: `/dashboard/payments/${payment?._id?.toString() ?? ""}`,
        };
      }),
      ...recentMaintenance.map((request) => {
        const propertyName = formatPropertyName(request?.propertyId);
        const description = `${
          request?.title || "Maintenance request"
        } at ${propertyName}`;
        const timestamp =
          request?.updatedAt?.toISOString?.() || new Date().toISOString();

        return {
          id: request?._id?.toString() ?? "unknown",
          type: "maintenance" as const,
          description,
          timestamp,
          status: request?.status,
          priority: request?.priority,
          href: `/dashboard/maintenance/${request?._id?.toString() ?? ""}`,
        };
      }),
      ...recentLeases.map((lease) => {
        const tenantName = formatName(lease?.tenantId);
        const propertyName = formatPropertyName(lease?.propertyId);
        const description = `${tenantName} lease ${
          lease?.status?.replace(/_/g, " ") || "unknown"
        } at ${propertyName}`;
        const timestamp =
          lease?.updatedAt?.toISOString?.() || new Date().toISOString();

        return {
          id: lease?._id?.toString() ?? "unknown",
          type: "lease" as const,
          description,
          timestamp,
          status: lease?.status,
          href: `/dashboard/leases/${lease?._id?.toString() ?? ""}`,
        };
      }),
    ]
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
      )
      .slice(0, 8);

    // -----------------------------------------------------------------------
    // Upcoming tasks (calendar events + expiring lease reminders + open maintenance)
    // -----------------------------------------------------------------------
    const [
      upcomingEvents,
      upcomingExpiringLeases,
      openHighPriorityMaintenance,
    ] = await Promise.all([
      Event.find({
        deletedAt: null,
        status: { $in: [EventStatus.SCHEDULED, EventStatus.CONFIRMED] },
        startDate: { $gte: now },
      })
        .sort({ startDate: 1 })
        .limit(5)
        .select("title startDate priority type")
        .lean(),
      Lease.find({
        status: LeaseStatus.ACTIVE,
        endDate: { $gte: now, $lte: thirtyDaysFromNow },
        deletedAt: null,
      })
        .sort({ endDate: 1 })
        .limit(3)
        .select("endDate tenantId propertyId")
        .populate([
          { path: "tenantId", select: "firstName lastName" },
          { path: "propertyId", select: "name" },
        ])
        .lean(),
      MaintenanceRequest.find({
        deletedAt: null,
        status: {
          $in: [MaintenanceStatus.SUBMITTED, MaintenanceStatus.ASSIGNED],
        },
        priority: {
          $in: [MaintenancePriority.HIGH, MaintenancePriority.EMERGENCY],
        },
      })
        .sort({ createdAt: 1 })
        .limit(3)
        .select("title createdAt priority propertyId")
        .populate({ path: "propertyId", select: "name" })
        .lean(),
    ]);

    const upcomingTasks: DashboardOverviewResponse["upcomingTasks"] = [];

    for (const event of upcomingEvents) {
      upcomingTasks.push({
        id: event?._id?.toString() ?? "unknown",
        title: event?.title ?? "Event",
        dueDate: event?.startDate
          ? new Date(event.startDate).toISOString()
          : now.toISOString(),
        priority: (event?.priority ||
          EventPriority.MEDIUM) as DashboardOverviewResponse["upcomingTasks"][number]["priority"],
        type: event?.type || EventType.GENERAL,
      });
    }

    for (const lease of upcomingExpiringLeases) {
      const tenantName = formatName(lease?.tenantId);
      const propertyName = formatPropertyName(lease?.propertyId);
      upcomingTasks.push({
        id: `lease-${lease?._id?.toString() ?? "unknown"}`,
        title: `Lease renewal - ${tenantName} (${propertyName})`,
        dueDate: lease?.endDate?.toISOString?.() || now.toISOString(),
        priority: "high",
        type: "lease_renewal",
      });
    }

    for (const request of openHighPriorityMaintenance) {
      const propertyName = formatPropertyName(request?.propertyId);
      upcomingTasks.push({
        id: `maintenance-${request?._id?.toString() ?? "unknown"}`,
        title: `${request?.title || "Maintenance follow-up"} (${propertyName})`,
        dueDate: request?.createdAt?.toISOString?.() || now.toISOString(),
        priority:
          request?.priority === MaintenancePriority.EMERGENCY
            ? "urgent"
            : "high",
        type: "maintenance",
      });
    }

    upcomingTasks.sort(
      (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
    );

    const trimmedTasks = upcomingTasks.slice(0, 8);

    const overdueInvoicesCount = await Invoice.countDocuments({
      deletedAt: null,
      ...buildEffectiveOverdueInvoiceFilter(now),
    });

    // -----------------------------------------------------------------------
    // Alert summaries
    // -----------------------------------------------------------------------
    // Always show the main 3 alerts (payment, maintenance, lease)
    const mainAlerts: DashboardOverviewResponse["alerts"] = [
      {
        id: "overdue-invoices",
        type: "payment",
        title: "Collections Due",
        message:
          overdueInvoicesCount > 0
            ? `${overdueInvoicesCount} overdue invoices require attention`
            : "No overdue invoices at this time",
        severity: overdueInvoicesCount > 0 ? "high" : "low",
        count: overdueInvoicesCount,
      },
      {
        id: "urgent-maintenance",
        type: "maintenance",
        title: "Urgent Maintenance",
        message:
          maintenanceStats.urgent > 0
            ? `${maintenanceStats.urgent} urgent maintenance requests require immediate attention`
            : "No urgent maintenance requests",
        severity:
          maintenanceStats.urgent >= 3
            ? "critical"
            : maintenanceStats.urgent > 0
              ? "high"
              : "low",
        count: maintenanceStats.urgent,
      },
      {
        id: "expiring-leases",
        type: "lease",
        title: "Expiring Leases",
        message:
          expiringLeasesCount > 0
            ? `${expiringLeasesCount} leases expiring within the next 30 days`
            : "No leases expiring soon",
        severity: expiringLeasesCount >= 5 ? "medium" : "low",
        count: expiringLeasesCount,
      },
    ];

    // Optional: Add pending applications alert only if there are any
    const alerts: DashboardOverviewResponse["alerts"] = [
      ...mainAlerts,
      ...(pendingApplications > 0
        ? [
            {
              id: "pending-applications",
              type: UserRole.TENANT as DashboardAlertType,
              title: "Pending Applications",
              message: `${pendingApplications} tenant applications awaiting review`,
              severity: "medium" as DashboardAlertSeverity,
              count: pendingApplications,
            },
          ]
        : []),
    ];

    const propertyTypes = Object.entries(propertyTypeCounts).map(
      ([type, count], index) => ({
        name: type
          .split("_")
          .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
          .join(" "),
        value: count,
        color: ALERT_COLOR_MAP[index % ALERT_COLOR_MAP.length],
      }),
    );

    const response: DashboardOverviewResponse = {
      overview: {
        totalProperties,
        totalUnits,
        occupiedUnits,
        occupancyRate,
        monthlyRevenue,
        yearlyRevenue,
        averageRent,
        collectionRate,
        totalTenants,
        activeTenants,
        pendingApplications,
        expiringLeases: expiringLeasesCount,
        maintenanceRequests: {
          total: maintenanceStats.total,
          open: maintenanceStats.open,
          inProgress: maintenanceStats.inProgress,
          completed: maintenanceStats.completed,
          urgent: maintenanceStats.urgent,
        },
        payments: {
          collected: paymentSummary.collected,
          collectedCount: paymentSummary.collectedCount,
          pending: paymentSummary.pending,
          pendingCount: paymentSummary.pendingCount,
          overdue: paymentSummary.overdue,
          overdueCount: paymentSummary.overdueCount,
          totalDue: paymentSummary.totalDue,
        },
      },
      alerts,
      trends: {
        revenue: trendData12Months,
        revenueByRange: {
          "7d": trendData7Days,
          "30d": trendData30Days,
          "12m": trendData12Months,
          lastYear: trendDataLastYear,
        },
      },
      propertyTypes,
      recentActivities: activities,
      upcomingTasks: trimmedTasks,
    };

    return createSuccessResponse(
      response,
      "Dashboard overview metrics retrieved successfully",
    );
  } catch (error) {
    return handleApiError(error, "Failed to load dashboard overview");
  }
});
