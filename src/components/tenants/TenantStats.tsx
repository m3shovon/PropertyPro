"use client";

import {
  Users,
  UserCheck,
  Clock,
  TrendingUp,
  TrendingDown,
  Calendar,
} from "lucide-react";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import type { TenantSummary } from "@/lib/tenant-query";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

interface TenantStatsProps {
  /**
   * Counts from GET /api/tenants/summary, aggregated in the database.
   *
   * This used to be a `tenants: Tenant[]` array that the component counted
   * itself. The array was a single fetched PAGE (the API clamps limit to 100),
   * so every card saturated at 100 while the table below reported the true
   * total from countDocuments(). Never derive these from a paginated list.
   */
  stats: TenantSummary;
}

export default function TenantStats({ stats }: TenantStatsProps) {
  const { t } = useLocalizationContext();

  const getApplicationTrend = () => {
    if (stats.lastMonthApplications === 0) {
      return { trend: "neutral", percentage: 0 };
    }

    const change =
      ((stats.thisMonthApplications - stats.lastMonthApplications) /
        stats.lastMonthApplications) *
      100;
    return {
      trend: change > 0 ? "up" : change < 0 ? "down" : "neutral",
      percentage: Math.abs(Math.round(change)),
    };
  };

  const applicationTrend = getApplicationTrend();

  return (
    <AnalyticsCardGrid className="lg:grid-cols-4">
      <AnalyticsCard
        title={t("tenants.stats.total.title")}
        value={stats.total}
        description={t("tenants.stats.total.description")}
        icon={Users}
        iconColor="primary"
      />

      <AnalyticsCard
        title={t("tenants.stats.active.title")}
        value={stats.active}
        description={t("tenants.stats.active.description")}
        icon={UserCheck}
        iconColor="success"
      />

      <AnalyticsCard
        title={t("tenants.stats.pending.title")}
        value={stats.pending}
        description={t("tenants.stats.pending.description")}
        icon={Clock}
        iconColor="warning"
      />

      <AnalyticsCard
        title={t("tenants.stats.thisMonth.title")}
        value={stats.thisMonthApplications}
        description={t("tenants.stats.thisMonth.description")}
        icon={Calendar}
        iconColor="info"
        trend={
          applicationTrend.trend !== "neutral"
            ? {
                value: t("tenants.stats.thisMonth.trend", {
                  values: { percentage: applicationTrend.percentage },
                }),
                isPositive: applicationTrend.trend === "up",
                icon:
                  applicationTrend.trend === "up" ? TrendingUp : TrendingDown,
              }
            : undefined
        }
      />
    </AnalyticsCardGrid>
  );
}
