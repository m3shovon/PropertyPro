"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useState, useEffect, useCallback } from "react";
import { showSimpleError } from "@/lib/toast-notifications";
import { GlobalSearch } from "@/components/ui/global-search";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import {
  AlertTriangle,
  Plus,
  Grid3X3,
  List,
  Calendar,
  Clock,
  RotateCcw,
  FileText,
  Eye,
  MoreHorizontal,
} from "lucide-react";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import { LeaseStatus } from "@/types";
import {
  leaseService,
  LeaseResponse,
  PaginatedLeasesResponse,
  LeaseQueryParams,
} from "@/lib/services/lease.service";
import { LeaseCard } from "@/components/leases/LeaseCard";
import {
  LeaseNumberCell,
  LeasePropertyCell,
  LeaseTenantCell,
  LeaseUnitCell,
} from "@/components/leases/LeaseTableCells";
import { useViewPreferencesStore } from "@/stores/view-preferences.store";
import { GlobalPagination } from "@/components/ui/global-pagination";

export default function ExpiringLeasesPage() {
  const router = useRouter();
  const { t, formatCurrency, formatDate } = useLocalizationContext();
  const [leases, setLeases] = useState<LeaseResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 12,
    total: 0,
    pages: 0,
    hasNext: false,
    hasPrev: false,
  });
  const [filters, setFilters] = useState<LeaseQueryParams>({
    page: 1,
    limit: 12,
    search: "",
    status: LeaseStatus.ACTIVE,
    sortBy: "endDate",
    sortOrder: "asc",
  });
  const viewMode = useViewPreferencesStore((state) => state.expiringLeasesView);
  const setViewMode = useViewPreferencesStore(
    (state) => state.setExpiringLeasesView,
  );
  const [timeFilter, setTimeFilter] = useState<"30" | "60" | "90">("30");
  const [stats, setStats] = useState({
    expiring30Days: 0,
    expiring60Days: 0,
    expiring90Days: 0,
    renewalReady: 0,
  });

  const fetchExpiringLeases = useCallback(
    async (
      currentFilters: LeaseQueryParams,
      currentTimeFilter: string,
      showFullLoading = false,
    ) => {
      try {
        // Only show full skeleton loaders on initial load, not during search
        if (showFullLoading) {
          setLoading(true);
        }
        setIsSearching(true);

        // Server-side pagination: the `expiring=N` filter selects active
        // leases ending within N days, and search/sort/counts all happen in
        // the database. The old fetch-1000-then-slice approach was silently
        // capped at 100 rows by parsePaginationParams.
        const response: PaginatedLeasesResponse = await leaseService.getLeases(
          {
            page: currentFilters.page || 1,
            limit: currentFilters.limit || 12,
            search: currentFilters.search || undefined,
            sortBy: currentFilters.sortBy,
            sortOrder: currentFilters.sortOrder,
            expiring: parseInt(currentTimeFilter) || 30,
          },
        );

        const serverPagination = response.pagination;
        setLeases(response.data);
        setPagination({
          page: serverPagination.page,
          limit: serverPagination.limit,
          total: serverPagination.total,
          pages: Math.max(1, serverPagination.totalPages),
          hasNext: serverPagination.hasNext,
          hasPrev: serverPagination.hasPrev,
        });
      } catch {
        showSimpleError(
          t("leases.expiring.toasts.loadErrorTitle"),
          t("leases.expiring.toasts.fetchError"),
        );
      } finally {
        setLoading(false);
        setIsSearching(false);
        setIsInitialLoad(false);
      }
    },
    [t],
  );

  const fetchStats = async () => {
    try {
      // Window counts are computed in the database over ALL active leases —
      // the old approach counted a fetch capped at 100 rows.
      const statsData = await leaseService.getLeaseStats();
      setStats({
        expiring30Days: statsData.expiring30,
        expiring60Days: statsData.expiring60,
        expiring90Days: statsData.expiring90,
        renewalReady: statsData.renewalReady,
      });
    } catch {
      // Failed to fetch lease stats
    }
  };

  // Initial load effect - runs once on mount
  useEffect(() => {
    fetchExpiringLeases(filters, timeFilter, true); // Show full loading on initial load
    fetchStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Effect to refetch when filters or timeFilter change (but not on initial mount)
  useEffect(() => {
    if (!isInitialLoad) {
      fetchExpiringLeases(filters, timeFilter, false); // Don't show full loading during search
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, timeFilter]);

  const handleSearch = useCallback((value: string) => {
    setSearchTerm(value);
    setFilters((prev) => ({ ...prev, search: value, page: 1 }));
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchTerm("");
    setFilters((prev) => ({ ...prev, search: "", page: 1 }));
  }, []);

  const handleSort = (sortBy: string, sortOrder: "asc" | "desc") => {
    setFilters((prev) => ({ ...prev, sortBy, sortOrder, page: 1 }));
  };

  const handlePageChange = (page: number) => {
    setFilters((prev) => ({ ...prev, page }));
  };
  const handlePageSizeChange = (newLimit: number) => {
    setFilters((prev) => ({ ...prev, limit: newLimit, page: 1 }));
  };

  const handleLeaseUpdate = () => {
    fetchExpiringLeases(filters, timeFilter, false);
    fetchStats();
  };

  const getDaysUntilExpiry = (endDate: string) => {
    const now = new Date();
    const expiry = new Date(endDate);
    const diffTime = expiry.getTime() - now.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  };

  const getUrgencyColor = (days: number) => {
    if (days <= 7) return "text-red-600";
    if (days <= 30) return "text-orange-600";
    return "text-yellow-600";
  };

  // Helper function to get urgency badge
  const getUrgencyBadge = (days: number) => {
    if (days <= 7) {
      return (
        <Badge variant="destructive">
          {t("leases.expiring.urgency.critical", { defaultValue: "Critical" })}
        </Badge>
      );
    } else if (days <= 30) {
      return (
        <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100">
          {t("leases.expiring.urgency.warning", { defaultValue: "Warning" })}
        </Badge>
      );
    } else {
      return (
        <Badge className="bg-yellow-100 text-yellow-800 hover:bg-yellow-100">
          {t("leases.expiring.urgency.upcoming", { defaultValue: "Upcoming" })}
        </Badge>
      );
    }
  };

  // Define columns for the DataTable
  const leaseColumns: DataTableColumn<LeaseResponse>[] = [
    {
      id: "leaseNumber",
      header: t("leases.table.leaseNumber"),
      cell: (lease) => (
        <LeaseNumberCell
          leaseId={lease._id}
          leaseNumber={lease.leaseNumber}
        />
      ),
      className: "min-w-[150px]",
    },
    {
      id: "property",
      header: t("leases.table.property"),
      cell: (lease) => (
        <LeasePropertyCell
          property={lease.propertyId}
          propertyNotAvailable={t("leases.labels.propertyNotAvailable")}
          addressNotAvailable={t("leases.labels.addressNotAvailable")}
        />
      ),
      className: "min-w-[200px]",
    },
    {
      id: "unit",
      header: t("leases.table.unit"),
      cell: (lease) => <LeaseUnitCell unit={lease.unit} />,
      visibility: "sm",
    },
    {
      id: "tenant",
      header: t("leases.expiring.table.tenant", { defaultValue: "Tenant" }),
      cell: (lease) => (
        <LeaseTenantCell
          tenant={lease.tenantId}
          unknownTenant={t("leases.labels.unknownTenant")}
          noEmail={t("leases.labels.noEmail")}
        />
      ),
    },
    {
      id: "rentAmount",
      header: t("leases.expiring.table.rent", { defaultValue: "Rent" }),
      visibility: "lg",
      cell: (lease) => (
        <div>
          <div className="font-medium">
            {formatCurrency(lease.unit?.rentAmount || lease.terms.rentAmount)}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("leases.labels.perMonth")}
          </div>
        </div>
      ),
    },
    {
      id: "expiryDate",
      header: t("leases.expiring.table.expiryDate", {
        defaultValue: "Expiry Date",
      }),
      visibility: "lg",
      cell: (lease) => (
        <div className="text-sm">{formatDate(lease.endDate)}</div>
      ),
    },
    {
      id: "daysLeft",
      header: t("leases.expiring.table.daysLeft", {
        defaultValue: "Days Left",
      }),
      visibility: "md",
      cell: (lease) => {
        const days = getDaysUntilExpiry(lease.endDate);
        return (
          <div className={`text-sm font-medium ${getUrgencyColor(days)}`}>
            {t("leases.expiring.labels.daysLeft", { values: { days } })}
          </div>
        );
      },
    },
    {
      id: "urgency",
      header: t("leases.expiring.table.urgency", { defaultValue: "Urgency" }),
      visibility: "xl",
      cell: (lease) => {
        const days = getDaysUntilExpiry(lease.endDate);
        return getUrgencyBadge(days);
      },
    },
    {
      id: "actions",
      header: t("leases.expiring.table.actions", { defaultValue: "Actions" }),
      align: "right",
      cell: (lease) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t("leases.expiring.table.actions", {
                defaultValue: "Actions",
              })} ${lease.leaseNumber}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>
              {t("leases.expiring.table.actionsLabel", {
                defaultValue: "Actions",
              })}
            </DropdownMenuLabel>
            <DropdownMenuItem asChild>
              <Link href={`/dashboard/leases/${lease._id}`}>
                <Eye className="mr-2 h-4 w-4" />
                {t("leases.expiring.table.viewDetails", {
                  defaultValue: "View Details",
                })}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/dashboard/leases/${lease._id}?action=renew`}>
                <RotateCcw className="mr-2 h-4 w-4" />
                {t("leases.expiring.table.renewLease", {
                  defaultValue: "Renew Lease",
                })}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/dashboard/leases/invoices?leaseId=${lease._id}`}>
                <FileText className="mr-2 h-4 w-4" />
                {t("leases.expiring.table.viewInvoices")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("leases.expiring.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("leases.expiring.header.subtitle")}
          </p>
        </div>
        <Button size="sm" onClick={() => router.push("/dashboard/leases/new")}>
          <Plus className="h-4 w-4" />
          {t("leases.actions.createLease")}
        </Button>
      </div>

      {/* Stats Cards */}
      <AnalyticsCardGrid className="lg:grid-cols-4">
        <AnalyticsCard
          title={t("leases.expiring.stats.next30Days")}
          value={stats.expiring30Days}
          icon={AlertTriangle}
          iconColor="error"
        />

        <AnalyticsCard
          title={t("leases.expiring.stats.next60Days")}
          value={stats.expiring60Days}
          icon={Calendar}
          iconColor="warning"
        />

        <AnalyticsCard
          title={t("leases.expiring.stats.next90Days")}
          value={stats.expiring90Days}
          icon={Clock}
          iconColor="warning"
        />

        <AnalyticsCard
          title={t("leases.expiring.stats.renewalReady")}
          value={stats.renewalReady}
          icon={RotateCcw}
          iconColor="info"
        />
      </AnalyticsCardGrid>

      {/* Expiring Leases Display with Integrated Filters */}
      <Card className="gap-2">
        <CardHeader>
          {/* Main Header */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-orange-50 dark:bg-orange-900/30 rounded-lg border border-orange-100 dark:border-orange-800">
                <AlertTriangle className="h-5 w-5 text-orange-600 dark:text-orange-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t("leases.expiring.card.title", {
                    values: { count: pagination.total },
                    defaultValue: `Expiring Leases (${pagination.total})`,
                  })}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t("leases.expiring.card.subtitle", {
                    defaultValue: "Leases expiring soon that require attention",
                  })}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {/* View Mode Toggle */}
              <div className="flex items-center border rounded-lg p-1 w-full sm:w-auto">
                <Button
                  variant={viewMode === "grid" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("grid")}
                  className="h-8 flex-1 sm:flex-none sm:px-3"
                >
                  <Grid3X3 className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "list" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("list")}
                  className="h-8 flex-1 sm:flex-none sm:px-3"
                >
                  <List className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          {/* Integrated Filters Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 p-4 bg-gray-50/50 dark:bg-gray-800/50 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            {/* Search - Using GlobalSearch with 300ms debounce */}
            <GlobalSearch
              placeholder={t("leases.expiring.filters.searchPlaceholder")}
              initialValue={searchTerm}
              debounceDelay={300}
              onSearch={handleSearch}
              onClear={handleClearSearch}
              isLoading={isSearching}
              className="flex-1 min-w-0"
              ariaLabel={t("leases.expiring.filters.searchAriaLabel")}
            />

            {/* Filter Controls */}
            <div className="flex flex-wrap items-center gap-3">
              {/* Time Range Filter */}
              <Select
                value={timeFilter}
                onValueChange={(value: "30" | "60" | "90") => {
                  setTimeFilter(value);
                  // A new window changes the result set; restart from page 1.
                  setFilters((prev) => ({ ...prev, page: 1 }));
                }}
              >
                <SelectTrigger className="w-[140px] h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t(
                      "leases.expiring.filters.timeRangePlaceholder",
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="30">
                    {t("leases.expiring.filters.next30Days")}
                  </SelectItem>
                  <SelectItem value="60">
                    {t("leases.expiring.filters.next60Days")}
                  </SelectItem>
                  <SelectItem value="90">
                    {t("leases.expiring.filters.next90Days")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {/* Sort */}
              <Select
                value={`${filters.sortBy}-${filters.sortOrder}`}
                onValueChange={(value) => {
                  const [sortBy, sortOrder] = value.split("-");
                  handleSort(sortBy, sortOrder as "asc" | "desc");
                }}
              >
                <SelectTrigger className="w-40 h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("leases.filters.sort")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="endDate-asc">
                    {t("leases.sort.endDateSoonest")}
                  </SelectItem>
                  <SelectItem value="endDate-desc">
                    {t("leases.sort.endDateLatest")}
                  </SelectItem>
                  <SelectItem value="terms.rentAmount-desc">
                    {t("leases.sort.rentHighToLow")}
                  </SelectItem>
                  <SelectItem value="terms.rentAmount-asc">
                    {t("leases.sort.rentLowToHigh")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {/* Expiring Leases Grid/List/Table.
              Gated on `!loading` as well as the count: leases starts empty, so
              on first paint this branch announced "no expiring leases" before
              the fetch had returned — the DataTable below owns the loading
              state, and this card was pre-empting it. */}
          {!loading && leases.length === 0 ? (
            <Card className="p-0">
              <CardContent className="p-12 text-center">
                <Calendar className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-semibold mb-2">
                  {t("leases.expiring.empty.noExpiringLeases")}
                </h3>
                <p className="text-muted-foreground mb-4">
                  {filters.search
                    ? t("leases.expiring.empty.noMatches")
                    : t("leases.expiring.empty.noUpcomingInRange", {
                        values: { days: Number(timeFilter) },
                      })}
                </p>
                <Button onClick={() => router.push("/dashboard/leases")}>
                  <FileText className="mr-2 h-4 w-4" />
                  {t("leases.expiring.actions.viewAllLeases")}
                </Button>
              </CardContent>
            </Card>
          ) : viewMode === "grid" ? (
            /* Grid View */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {leases?.map((lease) => {
                const daysUntilExpiry = getDaysUntilExpiry(lease.endDate);
                return (
                  <div key={lease._id} className="relative">
                    <LeaseCard
                      lease={lease}
                      onUpdate={handleLeaseUpdate}
                      onDelete={() => {}}
                    />
                    <div className="absolute top-2 right-2">
                      <Badge
                        variant="destructive"
                        className={`${getUrgencyColor(
                          daysUntilExpiry,
                        )} bg-white border`}
                      >
                        {t("leases.expiring.labels.daysLeft", {
                          values: { days: daysUntilExpiry },
                        })}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Table View */
            <DataTable<LeaseResponse>
              columns={leaseColumns}
              data={leases}
              loading={loading}
              getRowKey={(lease) => lease._id}
              onRowClick={(lease) =>
                router.push(`/dashboard/leases/${lease._id}`)
              }
              emptyState={{
                icon: <Calendar className="h-8 w-8 text-gray-400" />,
                title: t("leases.expiring.empty.noExpiringLeases"),
                description: filters.search
                  ? t("leases.expiring.empty.noMatches")
                  : t("leases.expiring.empty.noUpcomingInRange", {
                      values: { days: Number(timeFilter) },
                    }),
                action: (
                  <Button onClick={() => router.push("/dashboard/leases")}>
                    <FileText className="mr-2 h-4 w-4" />
                    {t("leases.expiring.actions.viewAllLeases")}
                  </Button>
                ),
              }}
            />
          )}
          {pagination.total > 0 && (
            <GlobalPagination
              currentPage={filters.page || 1}
              totalPages={pagination.pages}
              totalItems={pagination.total}
              pageSize={filters.limit ?? 10}
              onPageChange={handlePageChange}
              onPageSizeChange={handlePageSizeChange}
              showingLabel={t("common.showing", { defaultValue: "Showing" })}
              previousLabel={t("common.previous", { defaultValue: "Previous" })}
              nextLabel={t("common.next", { defaultValue: "Next" })}
              pageLabel={t("common.page", { defaultValue: "Page" })}
              ofLabel={t("common.of", { defaultValue: "of" })}
              itemsPerPageLabel={t("common.perPage", {
                defaultValue: "per page",
              })}
              disabled={loading || isSearching}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
