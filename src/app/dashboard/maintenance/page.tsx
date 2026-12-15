"use client";

import Link from "next/link";
import { toast } from "sonner";
import { useState, useEffect, useCallback } from "react";
import { useSession } from "@/lib/auth-client";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Wrench,
  Plus,
  Search,
  Calendar,
  AlertTriangle,
  Clock,
  User,
  X,
  Image,
  Grid3X3,
  List,
  AlertCircle,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
} from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useRouter, useSearchParams } from "next/navigation";
import { MaintenancePriority, MaintenanceStatus } from "@/types";
import { useMaintenanceStaff } from "@/hooks/use-maintenance-staff";
import { GlobalPagination } from "@/components/ui/global-pagination";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { useViewPreferencesStore } from "@/stores/view-preferences.store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { MaintenanceStatusManager } from "@/components/maintenance/maintenance-status-manager";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import { getDaysOverdue } from "@/lib/maintenance/overdue";

interface MaintenanceRequestWithPopulated {
  _id: string;
  title: string;
  description: string;
  category: string;
  priority: MaintenancePriority;
  status: MaintenanceStatus;
  estimatedCost?: number;
  actualCost?: number;
  scheduledDate?: Date;
  completedDate?: Date;
  createdAt: Date;
  updatedAt: Date;
  images: string[];
  property: {
    _id?: string;
    name: string;
    address: {
      street: string;
      city: string;
      state: string;
      zipCode: string;
    };
  };
  propertyId?: string | { _id?: string };
  unit?: {
    _id: string;
    unitNumber: string;
    unitType: string;
    status: string;
  };
  tenant: {
    user: {
      _id?: string;
      firstName: string;
      lastName: string;
      email: string;
      phone: string;
    };
  };
  tenantId?: string | { _id?: string };
  assignedTo?: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
}

export default function MaintenancePage() {
  const router = useRouter();
  const { data: session } = useSession();
  const { isTenant } = useAuthorization();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL_STATUSES");
  const [priorityFilter, setPriorityFilter] =
    useState<string>("ALL_PRIORITIES");
  const [categoryFilter, setCategoryFilter] =
    useState<string>("ALL_CATEGORIES");
  const [dateFilter, setDateFilter] = useState<string>("ALL_DATES");
  const [assignedFilter, setAssignedFilter] = useState<string>("ALL_ASSIGNED");
  const [overdueFilter, setOverdueFilter] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<string>("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const { t, formatCurrency: formatLocalizedCurrency, formatDate: formatLocalizedDate } =
    useLocalizationContext();
  const viewMode = useViewPreferencesStore((state) => state.maintenanceView);
  const setViewMode = useViewPreferencesStore(
    (state) => state.setMaintenanceView,
  );
  // Holds ONE page of results. This page used to walk every page of the API
  // into the browser and then filter, sort and slice the whole collection in
  // React; the server does all three now.
  const [maintenanceRequests, setMaintenanceRequests] = useState<
    MaintenanceRequestWithPopulated[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [stats, setStats] = useState({
    total: 0,
    open: 0,
    emergency: 0,
    inProgress: 0,
    overdue: 0,
  });
  const searchParams = useSearchParams();
  const urgentFilter = searchParams?.get("filter") === "urgent";

  // Fetch available maintenance staff for assignment
  const { staff: availableStaff } = useMaintenanceStaff();

  // Redirect tenants to their my-requests page
  useEffect(() => {
    if (session?.user && isTenant) {
      toast.info("Redirecting to your maintenance requests...");
      router.push("/dashboard/maintenance/my-requests");
    }
  }, [session, isTenant, router]);

  // Typing shouldn't fire a request per keystroke now that search is a
  // database query rather than an array filter.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Any change to what is being asked for returns the operator to page 1 —
  // page 7 of the previous result set is meaningless against a new one.
  useEffect(() => {
    setCurrentPage(1);
  }, [
    debouncedSearch,
    statusFilter,
    priorityFilter,
    categoryFilter,
    dateFilter,
    assignedFilter,
    overdueFilter,
    urgentFilter,
    sortBy,
    sortOrder,
    pageSize,
  ]);

  const fetchMaintenanceRequests = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams({
        page: String(currentPage),
        limit: String(pageSize),
        sortBy,
        sortOrder,
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (statusFilter !== "ALL_STATUSES") params.set("status", statusFilter);
      if (priorityFilter !== "ALL_PRIORITIES") {
        params.set("priority", priorityFilter);
      }
      if (categoryFilter !== "ALL_CATEGORIES") {
        params.set("category", categoryFilter);
      }
      if (dateFilter !== "ALL_DATES") params.set("createdWithin", dateFilter);
      if (assignedFilter !== "ALL_ASSIGNED") {
        params.set("assignedTo", assignedFilter);
      }
      if (overdueFilter) params.set("overdue", "true");
      // The sidebar links here with ?filter=urgent, which means "emergency
      // priority, still open" — the same thing the Emergency card counts.
      if (urgentFilter) {
        params.set("emergency", "true");
        params.set("openOnly", "true");
      }

      const response = await fetch(`/api/maintenance?${params.toString()}`);
      const json = await response.json();

      if (!response.ok) {
        throw new Error(
          json?.error || "Failed to load maintenance requests",
        );
      }

      setMaintenanceRequests(Array.isArray(json?.data) ? json.data : []);
      setTotalItems(Number(json?.pagination?.total ?? 0));
      setTotalPages(Math.max(1, Number(json?.pagination?.totalPages ?? 1)));
    } catch (err: any) {
      const errorMessage =
        err?.message || "Failed to load maintenance requests";
      setError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  }, [
    currentPage,
    pageSize,
    sortBy,
    sortOrder,
    debouncedSearch,
    statusFilter,
    priorityFilter,
    categoryFilter,
    dateFilter,
    assignedFilter,
    overdueFilter,
    urgentFilter,
  ]);

  // Counts span the whole collection, so they come from their own aggregation
  // rather than from the rows on screen — the cards used to describe only the
  // rows that had been loaded, and re-described themselves on every filter
  // change while still being labelled as totals.
  const fetchStats = useCallback(async () => {
    try {
      const response = await fetch("/api/maintenance/stats");
      const json = await response.json();
      if (response.ok && json?.data) setStats(json.data);
    } catch {
      // Non-fatal: the table is the page, the cards are decoration.
    }
  }, []);

  useEffect(() => {
    if (session && !isTenant) fetchMaintenanceRequests();
  }, [session, isTenant, fetchMaintenanceRequests]);

  useEffect(() => {
    if (session && !isTenant) fetchStats();
  }, [session, isTenant, fetchStats]);

  // Handle status updates
  const handleStatusUpdate = (
    requestId: string,
    newStatus: MaintenanceStatus,
  ) => {
    setMaintenanceRequests((prev) =>
      prev.map((request) =>
        request._id === requestId ? { ...request, status: newStatus } : request,
      ),
    );
  };

  // A status change moves counters as well as rows.
  const handleRequestUpdate = useCallback(() => {
    void Promise.all([fetchMaintenanceRequests(), fetchStats()]);
  }, [fetchMaintenanceRequests, fetchStats]);

  // The server returns exactly the rows to show, already filtered and sorted.
  const visibleRequests = maintenanceRequests;

  const hasActiveFilters =
    !!searchTerm ||
    statusFilter !== "ALL_STATUSES" ||
    priorityFilter !== "ALL_PRIORITIES" ||
    categoryFilter !== "ALL_CATEGORIES" ||
    dateFilter !== "ALL_DATES" ||
    assignedFilter !== "ALL_ASSIGNED" ||
    overdueFilter ||
    urgentFilter;
  const showEmptyState = visibleRequests.length === 0 && !loading;
  const emptyStateDescription = hasActiveFilters
    ? t("maintenance.empty.description")
    : t("maintenance.empty.descriptionStart");
  const emptyStateAction =
    showEmptyState && !hasActiveFilters ? (
      <Link href="/dashboard/maintenance/new">
        <Button>
          <Plus className="mr-2 h-4 w-4" />
          {t("maintenance.actions.createFirstRequest")}
        </Button>
      </Link>
    ) : undefined;

  // Cancelling the last row of the final page leaves currentPage past the end;
  // step back rather than stranding the operator on an empty page.
  useEffect(() => {
    if (!loading && currentPage > totalPages) setCurrentPage(totalPages);
  }, [loading, currentPage, totalPages]);

  const clearFilters = () => {
    setSearchTerm("");
    setStatusFilter("ALL_STATUSES");
    setPriorityFilter("ALL_PRIORITIES");
    setCategoryFilter("ALL_CATEGORIES");
    setDateFilter("ALL_DATES");
    setAssignedFilter("ALL_ASSIGNED");
    setOverdueFilter(false);
    setSortBy("createdAt");
    setSortOrder("desc");
  };

  const handlePageChange = (page: number) => setCurrentPage(page);
  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    setCurrentPage(1);
  };

  const getPriorityColor = (priority: MaintenancePriority | undefined) => {
    if (!priority) return "outline";

    switch (priority) {
      case MaintenancePriority.EMERGENCY:
        return "destructive";
      case MaintenancePriority.HIGH:
        return "destructive";
      case MaintenancePriority.MEDIUM:
        return "default";
      case MaintenancePriority.LOW:
        return "secondary";
      default:
        return "outline";
    }
  };

  // Both were hardcoded to en-US/USD while the rest of the module — the detail
  // page included — renders through the localization context, so the same cost
  // appeared in two different currencies on two screens.
  const formatCurrency = (amount: number | undefined) => {
    if (amount === undefined || amount === null) return "-";
    return formatLocalizedCurrency(amount);
  };

  const formatDate = (date: Date | string | undefined) => {
    if (!date) return "N/A";

    try {
      const dateObj = typeof date === "string" ? new Date(date) : date;
      if (isNaN(dateObj.getTime())) return "N/A";

      return formatLocalizedDate(dateObj, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (error) {
      // Silently handle date formatting errors
      return "N/A";
    }
  };

  const truncateWords = (text: string | undefined, maxWords: number) => {
    if (!text) return "N/A";

    const trimmedText = text.trim();
    if (!trimmedText) return "N/A";

    const words = trimmedText.split(/\s+/);
    if (words.length <= maxWords) return trimmedText;

    return `${words.slice(0, maxWords).join(" ")}...`;
  };

  // Define columns for DataTable
  const maintenanceColumns: DataTableColumn<MaintenanceRequestWithPopulated>[] =
    [
      {
        id: "request",
        header: t("maintenance.table.headers.request"),
        cell: (request) => (
          <Link
            href={`/dashboard/maintenance/${request._id}`}
            className="group inline-flex flex-col space-y-1 text-foreground transition-colors"
          >
            <div className="font-medium text-sm line-clamp-2 transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
              {truncateWords(request?.title, 3)}
            </div>
            <div className="text-xs text-muted-foreground line-clamp-1">
              {request?.category || "N/A"}
            </div>
            {(request?.images?.length || 0) > 0 && (
              <div className="flex items-center text-xs text-muted-foreground">
                <Image className="h-3 w-3 mr-1" />
                {/* The old string was "{count} image{s}" and nothing ever
                    supplied `{s}`, so every row read "3 image{s}". The
                    translator has no plural machinery, so the two forms are
                    separate keys. */}
                {t(
                  (request?.images?.length || 0) === 1
                    ? "maintenance.labels.imageOne"
                    : "maintenance.labels.imageOther",
                  { values: { count: request?.images?.length || 0 } },
                )}
              </div>
            )}
          </Link>
        ),
      },
      {
        id: "property",
        header: t("maintenance.table.headers.property"),
        visibility: "lg" as const,
        cell: (request) => {
          const propertyId =
            request?.property?._id ||
            (typeof request?.propertyId === "string"
              ? request.propertyId
              : request?.propertyId?._id);

          const propertyContent = (
            <>
              <div className="font-medium text-sm truncate transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
                {truncateWords(request?.property?.name, 4)}
              </div>
              {request?.unit && (
                <div className="text-xs text-blue-600 truncate">
                  {t("maintenance.labels.unit", {
                    values: { number: request.unit.unitNumber },
                  })}{" "}
                  ({request.unit.unitType})
                </div>
              )}
              <div className="text-xs text-muted-foreground truncate">
                {request?.property?.address?.city || "N/A"},{" "}
                {request?.property?.address?.state || "N/A"}
              </div>
            </>
          );

          if (!propertyId) {
            return <div>{propertyContent}</div>;
          }

          return (
            <Link
              href={`/dashboard/properties/${propertyId}`}
              className="group inline-flex flex-col text-foreground transition-colors"
            >
              {propertyContent}
            </Link>
          );
        },
      },
      {
        id: "tenant",
        header: t("maintenance.table.headers.tenant"),
        visibility: "xl" as const,
        cell: (request) => {
          const tenantId =
            request?.tenant?.user?._id ||
            (typeof request?.tenantId === "string"
              ? request.tenantId
              : request?.tenantId?._id);

          const tenantContent = (
            <>
              <div className="font-medium text-sm truncate transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
                {request?.tenant?.user?.firstName || "N/A"}{" "}
                {request?.tenant?.user?.lastName || ""}
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {request?.tenant?.user?.email || "N/A"}
              </div>
            </>
          );

          if (!tenantId) {
            return <div>{tenantContent}</div>;
          }

          return (
            <Link
              href={`/dashboard/tenants/${tenantId}`}
              className="group inline-flex flex-col text-foreground transition-colors"
            >
              {tenantContent}
            </Link>
          );
        },
      },
      {
        id: "priority",
        header: t("maintenance.table.headers.priority"),
        cell: (request) => (
          <Badge
            variant={getPriorityColor(request?.priority)}
            className="capitalize text-xs"
          >
            {request?.priority === MaintenancePriority.EMERGENCY && (
              <AlertTriangle className="h-3 w-3 mr-1" />
            )}
            <span className="truncate">
              {request?.priority === MaintenancePriority.EMERGENCY
                ? "Emerg"
                : request?.priority || "N/A"}
            </span>
          </Badge>
        ),
      },
      {
        id: "status",
        header: t("maintenance.table.headers.status"),
        cell: (request) => (
          <StatusBadge
            status={request?.status}
            label={request?.status?.replaceAll("_", " ") || "N/A"}
          />
        ),
      },
      {
        id: "assignedTo",
        header: t("maintenance.table.headers.assignedTo"),
        visibility: "lg" as const,
        cell: (request) =>
          request?.assignedTo ? (
            <div className="font-medium text-sm truncate">
              {request?.assignedTo?.firstName || "N/A"}{" "}
              {request?.assignedTo?.lastName || ""}
            </div>
          ) : (
            <span className="text-muted-foreground text-sm">
              {t("maintenance.labels.unassigned")}
            </span>
          ),
      },
      {
        id: "cost",
        header: t("maintenance.table.headers.cost"),
        visibility: "xl" as const,
        cell: (request) => (
          <div className="space-y-1">
            {request?.estimatedCost && (
              <div className="text-xs">
                {t("maintenance.labels.est")}{" "}
                {formatCurrency(request.estimatedCost)}
              </div>
            )}
            {request?.actualCost && (
              <div className="text-xs font-medium">
                {formatCurrency(request.actualCost)}
              </div>
            )}
            {!request?.estimatedCost && !request?.actualCost && (
              <span className="text-muted-foreground text-xs">-</span>
            )}
          </div>
        ),
      },
      {
        id: "created",
        header: t("maintenance.table.headers.created"),
        visibility: "lg" as const,
        cell: (request) => (
          <div className="flex items-center space-x-1 text-xs">
            <Calendar className="h-3 w-3 text-muted-foreground" />
            <span className="truncate">{formatDate(request?.createdAt)}</span>
          </div>
        ),
      },
      {
        id: "overdue",
        header: t("maintenance.table.headers.overdue"),
        visibility: "xl" as const,
        cell: (request) => {
          const daysOverdue = getDaysOverdue(
            request?.createdAt,
            request?.priority,
            request?.status,
          );
          return daysOverdue > 0 ? (
            <div className="text-xs text-red-600 font-medium">
              {daysOverdue}d
            </div>
          ) : (
            <span className="text-muted-foreground text-xs">-</span>
          );
        },
      },
      {
        id: "actions",
        header: t("maintenance.table.headers.actions"),
        align: "right" as const,
        cell: (request) => (
          <MaintenanceStatusManager
            request={request as any}
            onStatusUpdate={handleStatusUpdate}
            onRequestUpdate={handleRequestUpdate}
            availableStaff={availableStaff}
          />
        ),
      },
    ];

  if (error) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("maintenance.header.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t("maintenance.header.subtitle")}
            </p>
          </div>
          <Link href="/dashboard/maintenance/new">
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              {t("maintenance.newRequestButton")}
            </Button>
          </Link>
        </div>
        <div className="flex flex-col items-center justify-center min-h-100 space-y-4">
          <AlertTriangle className="h-12 w-12 text-muted-foreground" />
          <h2 className="text-xl font-semibold">
            {t("maintenance.error.failedToLoad")}
          </h2>
          <p className="text-muted-foreground text-center">{error}</p>
          <Button onClick={fetchMaintenanceRequests}>
            {t("maintenance.error.tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("maintenance.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("maintenance.header.subtitle")}
          </p>
        </div>
        <div className="flex items-center space-x-2">
          <Link href="/dashboard/maintenance/new">
            <Button size="sm">
              <Plus className="h-4 w-4" />
              {t("maintenance.newRequestButton")}
            </Button>
          </Link>
        </div>
      </div>

      {/* Stats Cards */}
      <AnalyticsCardGrid className="md:grid-cols-4 lg:grid-cols-4">
        <AnalyticsCard
          title={t("maintenance.stats.totalRequests")}
          // "Active maintenance requests" described a count that included
          // completed and cancelled ones. `open` is what the label promises.
          value={stats.open}
          description={t("maintenance.stats.activeRequests")}
          icon={Wrench}
          iconColor="primary"
        />
        <AnalyticsCard
          title={t("maintenance.stats.emergency")}
          value={stats.emergency}
          description={t("maintenance.stats.urgentAttention")}
          icon={AlertTriangle}
          iconColor="error"
        />
        <AnalyticsCard
          title={t("maintenance.stats.inProgress")}
          value={stats.inProgress}
          description={t("maintenance.stats.currentlyWorking")}
          icon={Clock}
          iconColor="info"
        />
        <AnalyticsCard
          title={t("maintenance.stats.overdue")}
          value={stats.overdue}
          description={t("maintenance.stats.pastSla")}
          icon={AlertCircle}
          iconColor="warning"
        />
      </AnalyticsCardGrid>

      {/* Maintenance Requests with Integrated Filters */}
      <Card className="gap-2">
        <CardHeader>
          {/* Main Header */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-100 dark:border-blue-800">
                <Wrench className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t("maintenance.table.title", {
                    values: { count: totalItems },
                  })}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t("maintenance.table.subtitle")}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {/* View Mode Toggle */}
              <div className="flex items-center border rounded-lg p-1 w-full sm:w-auto">
                <Button
                  variant={viewMode === "table" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("table")}
                  className="h-8 flex-1 sm:flex-none sm:px-3"
                >
                  <List className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "cards" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("cards")}
                  className="h-8 flex-1 sm:flex-none sm:px-3"
                >
                  <Grid3X3 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          {/* Integrated Filters Bar - Single Row */}
          <div className="flex flex-col lg:flex-row lg:items-start gap-4 p-4 bg-gray-50/50 dark:bg-gray-800/50 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            {/* Search. `flex-1 min-w-0` let the (now longer) filter row squeeze
                this down to just the magnifier icon, so give it a floor and
                let the filters wrap underneath instead. */}
            <div className="relative w-full lg:w-72 shrink-0">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
              <Input
                placeholder={t("maintenance.filters.searchPlaceholder")}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10 h-10 border-gray-200 dark:border-gray-700 focus:border-blue-400 dark:focus:border-blue-500 focus:ring-1 focus:ring-blue-400 dark:focus:ring-blue-500 bg-white dark:bg-gray-800"
              />
            </div>

            {/* Filters */}
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-10 w-35 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("maintenance.filters.statusPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_STATUSES">
                    {t("maintenance.filters.options.allStatuses")}
                  </SelectItem>
                  <SelectItem value={MaintenanceStatus.SUBMITTED}>
                    {t("maintenance.status.submitted")}
                  </SelectItem>
                  <SelectItem value={MaintenanceStatus.ASSIGNED}>
                    {t("maintenance.status.assigned")}
                  </SelectItem>
                  <SelectItem value={MaintenanceStatus.IN_PROGRESS}>
                    {t("maintenance.status.inProgress")}
                  </SelectItem>
                  <SelectItem value={MaintenanceStatus.COMPLETED}>
                    {t("maintenance.status.completed")}
                  </SelectItem>
                  <SelectItem value={MaintenanceStatus.CANCELLED}>
                    {t("maintenance.status.cancelled")}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="h-10 w-35 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("maintenance.filters.priorityPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_PRIORITIES">
                    {t("maintenance.filters.options.allPriorities")}
                  </SelectItem>
                  <SelectItem value={MaintenancePriority.LOW}>
                    {t("maintenance.priority.low")}
                  </SelectItem>
                  <SelectItem value={MaintenancePriority.MEDIUM}>
                    {t("maintenance.priority.medium")}
                  </SelectItem>
                  <SelectItem value={MaintenancePriority.HIGH}>
                    {t("maintenance.priority.high")}
                  </SelectItem>
                  <SelectItem value={MaintenancePriority.EMERGENCY}>
                    {t("maintenance.priority.emergency")}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="h-10 w-37.5 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("maintenance.filters.categoryPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_CATEGORIES">
                    {t("maintenance.filters.options.allCategories")}
                  </SelectItem>
                  <SelectItem value="Plumbing">
                    {t("maintenance.category.plumbing")}
                  </SelectItem>
                  <SelectItem value="HVAC">
                    {t("maintenance.category.hvac")}
                  </SelectItem>
                  <SelectItem value="Electrical">
                    {t("maintenance.category.electrical")}
                  </SelectItem>
                  <SelectItem value="General Repair">
                    {t("maintenance.category.generalRepair")}
                  </SelectItem>
                  <SelectItem value="Appliances">
                    {t("maintenance.category.appliances")}
                  </SelectItem>
                  <SelectItem value="Flooring">
                    {t("maintenance.category.flooring")}
                  </SelectItem>
                  <SelectItem value="Painting">
                    {t("maintenance.category.painting")}
                  </SelectItem>
                  <SelectItem value="Roofing">
                    {t("maintenance.category.roofing")}
                  </SelectItem>
                  <SelectItem value="Windows">
                    {t("maintenance.category.windows")}
                  </SelectItem>
                  <SelectItem value="Doors">
                    {t("maintenance.category.doors")}
                  </SelectItem>
                  <SelectItem value="Landscaping">
                    {t("maintenance.category.landscaping")}
                  </SelectItem>
                  <SelectItem value="Pest Control">
                    {t("maintenance.category.pestControl")}
                  </SelectItem>
                  <SelectItem value="Security">
                    {t("maintenance.category.security")}
                  </SelectItem>
                  <SelectItem value="Emergency">
                    {t("maintenance.category.emergency")}
                  </SelectItem>
                  <SelectItem value="Other">
                    {t("maintenance.category.other")}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select value={dateFilter} onValueChange={setDateFilter}>
                <SelectTrigger className="h-10 w-27.5 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("maintenance.filters.datePlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_DATES">
                    {t("maintenance.filters.options.allDates")}
                  </SelectItem>
                  <SelectItem value="TODAY">
                    {t("maintenance.filters.options.today")}
                  </SelectItem>
                  <SelectItem value="THIS_WEEK">
                    {t("maintenance.filters.options.thisWeek")}
                  </SelectItem>
                  <SelectItem value="THIS_MONTH">
                    {t("maintenance.filters.options.thisMonth")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {/* Assignment. The state and its translations already existed;
                  the control itself was never rendered, so the filter could
                  not be reached at all. */}
              <Select value={assignedFilter} onValueChange={setAssignedFilter}>
                <SelectTrigger className="h-10 w-35 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("maintenance.filters.assignmentPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_ASSIGNED">
                    {t("maintenance.filters.options.allAssigned")}
                  </SelectItem>
                  <SelectItem value="ASSIGNED">
                    {t("maintenance.filters.options.assigned")}
                  </SelectItem>
                  <SelectItem value="UNASSIGNED">
                    {t("maintenance.filters.options.unassigned")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {/* Sort — likewise wired to state that nothing could change. */}
              <div className="flex items-center gap-1">
                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="h-10 w-35 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                    <SelectValue
                      placeholder={t("maintenance.filters.sortBy")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="createdAt">
                      {t("maintenance.filters.options.dateCreated")}
                    </SelectItem>
                    <SelectItem value="title">
                      {t("maintenance.filters.options.title")}
                    </SelectItem>
                    <SelectItem value="priority">
                      {t("maintenance.filters.options.priority")}
                    </SelectItem>
                    <SelectItem value="status">
                      {t("maintenance.filters.options.status")}
                    </SelectItem>
                    <SelectItem value="estimatedCost">
                      {t("maintenance.filters.options.cost")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-10 w-10 p-0"
                  aria-label={t("maintenance.filters.sortBy")}
                  onClick={() =>
                    setSortOrder((order) => (order === "asc" ? "desc" : "asc"))
                  }
                >
                  {sortOrder === "asc" ? (
                    <ArrowUpNarrowWide className="h-4 w-4" />
                  ) : (
                    <ArrowDownWideNarrow className="h-4 w-4" />
                  )}
                </Button>
              </div>

              <div className="flex items-center gap-2 h-10 px-3 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                <Switch
                  id="overdue-only"
                  checked={overdueFilter}
                  onCheckedChange={setOverdueFilter}
                />
                <Label
                  htmlFor="overdue-only"
                  className="text-sm whitespace-nowrap"
                >
                  {t("maintenance.filters.showOverdue")}
                </Label>
              </div>

              {/* Clear Filters. The button reset assignment, overdue and sort
                  but its visibility condition ignored them, so a filter set
                  only through those controls left no way to clear it. */}
              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-10 px-3 text-gray-500 hover:text-gray-700"
                >
                  <X className="h-4 w-4 mr-1" />
                  {t("maintenance.actions.clearFilters")}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {viewMode === "table" ? (
            <div className="hidden md:block max-w-full">
              <DataTable<MaintenanceRequestWithPopulated>
                columns={maintenanceColumns}
                data={visibleRequests}
                getRowKey={(request) => request._id}
                loading={loading}
                emptyState={{
                  icon: <Wrench className="h-12 w-12 text-muted-foreground" />,
                  title: t("maintenance.empty.title"),
                  description: emptyStateDescription,
                  action: emptyStateAction,
                }}
                striped
              />
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {visibleRequests.map((request) => {
                const daysOverdue = getDaysOverdue(
                  request?.createdAt,
                  request?.priority,
                  request?.status,
                );

                return (
                  <Card
                    key={request._id}
                    className="hover:shadow-md transition-shadow"
                  >
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="space-y-1 flex-1">
                          <CardTitle className="text-base line-clamp-2">
                            {truncateWords(request?.title, 3)}
                          </CardTitle>
                          <div className="flex items-center gap-2">
                            <Badge
                              variant={
                                getPriorityColor(request?.priority) as any
                              }
                              className="text-xs"
                            >
                              {request?.priority || "N/A"}
                            </Badge>
                            <StatusBadge
                              status={request?.status}
                              label={
                                request?.status?.replaceAll("_", " ") || "N/A"
                              }
                            />
                          </div>
                        </div>
                        <MaintenanceStatusManager
                          request={request as any}
                          onStatusUpdate={handleStatusUpdate}
                          onRequestUpdate={handleRequestUpdate}
                          availableStaff={availableStaff}
                        />
                      </div>
                    </CardHeader>
                    <CardContent className="pt-0 space-y-3">
                      <div className="text-sm text-muted-foreground line-clamp-2">
                        {request?.description ||
                          t("maintenance.labels.noDescription")}
                      </div>

                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("maintenance.card.property")}
                          </div>
                          <div className="truncate">
                            {truncateWords(request?.property?.name, 4)}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("maintenance.card.tenant")}
                          </div>
                          <div className="truncate">
                            {request?.tenant?.user?.firstName || "N/A"}{" "}
                            {request?.tenant?.user?.lastName || ""}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("maintenance.card.category")}
                          </div>
                          <div className="truncate">
                            {request?.category || "N/A"}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("maintenance.card.cost")}
                          </div>
                          <div className="truncate">
                            {formatCurrency(
                              request?.estimatedCost ?? request?.actualCost,
                            )}
                          </div>
                        </div>
                      </div>

                      {request?.assignedTo && (
                        <div className="flex items-center gap-2 text-sm">
                          <User className="h-4 w-4 text-muted-foreground" />
                          <span className="text-muted-foreground">
                            {t("maintenance.card.assignedTo")}
                          </span>
                          <span>
                            {request.assignedTo.firstName}{" "}
                            {request.assignedTo.lastName}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {formatDate(request?.createdAt)}
                        </div>
                        {daysOverdue > 0 && (
                          <Badge variant="destructive" className="text-xs">
                            {t("maintenance.card.daysOverdue", {
                              values: { days: daysOverdue },
                            })}
                          </Badge>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Mobile Table View */}
          {viewMode === "table" && (
            <div className="md:hidden">
              <div className="space-y-4">
                {visibleRequests.map((request) => {
                  const daysOverdue = getDaysOverdue(
                    request?.createdAt,
                    request?.priority,
                    request?.status,
                  );

                  return (
                    <Card key={request._id} className="p-4">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="space-y-1 flex-1">
                            <h3 className="font-medium line-clamp-2">
                              {truncateWords(request?.title, 3)}
                            </h3>
                            <div className="flex items-center gap-2">
                              <Badge
                                variant={
                                  getPriorityColor(request?.priority) as any
                                }
                                className="text-xs"
                              >
                                {request?.priority || "N/A"}
                              </Badge>
                              <StatusBadge
                                status={request?.status}
                                label={
                                  request?.status?.replaceAll("_", " ") ||
                                  "N/A"
                                }
                              />
                            </div>
                          </div>
                          <MaintenanceStatusManager
                            request={request as any}
                            onStatusUpdate={handleStatusUpdate}
                            onRequestUpdate={handleRequestUpdate}
                            availableStaff={availableStaff}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-sm">
                          <div>
                            <span className="text-muted-foreground">
                              {t("maintenance.card.property")}:
                            </span>
                            <div className="truncate">
                              {truncateWords(request?.property?.name, 4)}
                              {request?.unit && (
                                <div className="text-xs text-blue-600">
                                  Unit {request.unit.unitNumber}
                                </div>
                              )}
                            </div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              {t("maintenance.card.tenant")}:
                            </span>
                            <div className="truncate">
                              {request?.tenant?.user?.firstName || "N/A"}{" "}
                              {request?.tenant?.user?.lastName || ""}
                            </div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              {t("maintenance.card.created")}:
                            </span>
                            <div>{formatDate(request?.createdAt)}</div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              {t("maintenance.card.cost")}:
                            </span>
                            <div>
                              {formatCurrency(
                                request?.estimatedCost ?? request?.actualCost,
                              )}
                            </div>
                          </div>
                        </div>

                        {daysOverdue > 0 && (
                          <Badge
                            variant="destructive"
                            className="text-xs w-fit"
                          >
                            {t("maintenance.card.daysOverdue", {
                              values: { days: daysOverdue },
                            })}
                          </Badge>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {showEmptyState && (
            <div
              className={`flex flex-col items-center justify-center py-12 space-y-4 ${
                viewMode === "table" ? "md:hidden" : ""
              }`}
            >
              <Wrench className="h-12 w-12 text-muted-foreground" />
              <h3 className="text-lg font-semibold">
                {t("maintenance.empty.title")}
              </h3>
              <p className="text-muted-foreground text-center">
                {emptyStateDescription}
              </p>
              {emptyStateAction}
            </div>
          )}
          {totalItems > 0 && (
            <GlobalPagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={totalItems}
              pageSize={pageSize}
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
              disabled={loading}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
