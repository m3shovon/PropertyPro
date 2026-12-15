"use client";

import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useState, useEffect, useCallback } from "react";
import { GlobalSearch } from "@/components/ui/global-search";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { useViewPreferencesStore } from "@/stores/view-preferences.store";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  FileText,
  Plus,
  MoreHorizontal,
  Eye,
  Edit,
  AlertTriangle,
  Grid3X3,
  List,
  X,
  Trash2,
  CheckCircle,
  Clock,
  XCircle,
  Archive,
  ArchiveRestore,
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
import { GlobalPagination } from "@/components/ui/global-pagination";
import { StatusBadge } from "@/components/ui/status-badge";
import { DeleteConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useAuthorization } from "@/hooks/useAuthorization";
import {
  canArchiveLease,
  canDeleteLease,
  canEditLease,
  canTerminateLease,
} from "@/components/leases/LeaseStatusBadge";
import { TerminateLeaseDialog } from "@/components/leases/TerminateLeaseDialog";

export default function LeasesPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const { isTenant, can } = useAuthorization();
  // Deleting a lease now needs its own grant, so a role that can edit but
  // not delete never sees an action the API would refuse.
  const canDelete = can("lease_delete");
  const { t, formatCurrency } = useLocalizationContext();
  const [leases, setLeases] = useState<LeaseResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  // Track if this is the initial load (for showing skeleton loaders only on first load)
  const [isInitialLoad, setIsInitialLoad] = useState(true);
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
    status: undefined,
    sortBy: "createdAt",
    sortOrder: "desc",
    archived: false,
  });

  // Redirect tenants to their "My Leases" page
  // UI state/hooks must be declared before any early returns so hooks order is stable
  const viewMode = useViewPreferencesStore((state) => state.leasesView);
  const setViewMode = useViewPreferencesStore((state) => state.setLeasesView);
  const [stats, setStats] = useState({
    total: 0,
    active: 0,
    draft: 0,
    pending: 0,
    pendingSignature: 0,
    expired: 0,
    terminated: 0,
    expiring30: 0,
  });
  const [showTerminateDialog, setShowTerminateDialog] = useState(false);
  const [leaseToTerminate, setLeaseToTerminate] =
    useState<LeaseResponse | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchLeases = async (
    currentFilters: LeaseQueryParams,
    showFullLoading = false
  ) => {
    try {
      // Only show full skeleton loaders on initial load, not during search
      if (showFullLoading) {
        setLoading(true);
      }

      // TENANT view: fetch from tenant dashboard, then apply filters/sort/pagination client-side
      if (session?.user && isTenant) {
        const response = await fetch("/api/tenant/dashboard");
        const data = await response.json();

        if (data.success) {
          const allLeases: LeaseResponse[] = (data.data?.allLeases ||
            []) as LeaseResponse[];

          // Apply status + search filters
          const search = (currentFilters.search || "").toLowerCase().trim();
          const filtered = allLeases.filter((lease) => {
            const matchesStatus =
              !currentFilters.status ||
              lease.status === currentFilters.status ||
              (currentFilters.status === LeaseStatus.PENDING &&
                lease.status === LeaseStatus.PENDING_SIGNATURE);
            if (!search) return matchesStatus;

            const haystack = [
              lease.propertyId?.name,
              lease.propertyId?.address?.street,
              lease.propertyId?.address?.city,
              lease.tenantId?.firstName,
              lease.tenantId?.lastName,
              lease.tenantId?.email,
              lease.unit?.unitNumber,
              lease.status,
            ]
              .filter(Boolean)
              .map((v) => String(v).toLowerCase());

            const matchesSearch = haystack.some((v) => v.includes(search));
            return matchesStatus && matchesSearch;
          });

          // Sorting
          const sortBy = currentFilters.sortBy || "createdAt";
          const sortOrder = currentFilters.sortOrder || "desc";
          const get = (obj: any, path: string) =>
            path
              .split(".")
              .reduce((acc, key) => (acc == null ? acc : acc[key]), obj);

          const getSortVal = (lease: LeaseResponse) => {
            if (sortBy === "terms.rentAmount") {
              return lease.unit?.rentAmount ?? lease.terms?.rentAmount ?? 0;
            }
            const v = get(lease, sortBy);
            if (!v) return 0;
            const key = sortBy.toLowerCase();
            if (
              key.includes("date") ||
              key.includes("createdat") ||
              key.includes("updatedat")
            ) {
              const t = new Date(v as any).getTime();
              return Number.isNaN(t) ? 0 : t;
            }
            return typeof v === "number" ? v : String(v).toLowerCase();
          };

          const sorted = [...filtered].sort((a, b) => {
            const av = getSortVal(a);
            const bv = getSortVal(b);

            if (typeof av === "number" && typeof bv === "number") {
              return sortOrder === "asc" ? av - bv : bv - av;
            }
            return sortOrder === "asc"
              ? String(av).localeCompare(String(bv))
              : String(bv).localeCompare(String(av));
          });

          // Pagination
          const page = currentFilters.page || 1;
          const limit = currentFilters.limit || 10;
          const total = sorted.length;
          const pages = Math.max(1, Math.ceil(total / limit));
          const start = (page - 1) * limit;
          const paginated = sorted.slice(start, start + limit);

          setLeases(paginated);
          setPagination({
            page,
            limit,
            total,
            pages,
            hasNext: page < pages,
            hasPrev: page > 1,
          });
        } else {
          showSimpleError(
            "Load Error",
            t("leases.toasts.fetchYourLeasesError")
          );
        }
      } else {
        // ADMIN/MANAGER: server-side pagination. Filtering, search, sort and
        // counts all happen in the database — the old fetch-1000-then-slice
        // approach was silently capped at 100 rows by parsePaginationParams.
        const response: PaginatedLeasesResponse = await leaseService.getLeases({
          page: currentFilters.page || 1,
          limit: currentFilters.limit || 12,
          search: currentFilters.search || undefined,
          status: currentFilters.status,
          sortBy: currentFilters.sortBy,
          sortOrder: currentFilters.sortOrder,
          archived: currentFilters.archived,
        });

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
      }
    } catch {
      showSimpleError("Load Error", t("leases.toasts.fetchError"));
    } finally {
      setLoading(false);
      setIsSearching(false);
      setIsInitialLoad(false);
    }
  };

  const fetchStats = async () => {
    try {
      if (session?.user && isTenant) {
        // For tenants, calculate stats from their leases
        const response = await fetch("/api/tenant/dashboard");
        const data = await response.json();

        if (data.success && data.data.allLeases) {
          const tenantLeases = data.data.allLeases;
          const now = new Date();

          const statsData = {
            total: tenantLeases.length,
            active: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.ACTIVE
            ).length,
            draft: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.DRAFT
            ).length,
            pending: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.PENDING
            ).length,
            pendingSignature: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.PENDING_SIGNATURE
            ).length,
            expired: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.EXPIRED
            ).length,
            terminated: tenantLeases.filter(
              (lease: any) => lease.status === LeaseStatus.TERMINATED
            ).length,
            expiring30: tenantLeases.filter((lease: any) => {
              const endDate = new Date(lease.endDate);
              const daysUntilExpiration = Math.ceil(
                (endDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
              );
              return daysUntilExpiration <= 30 && daysUntilExpiration > 0;
            }).length,
          };

          setStats(statsData);
        }
      } else {
        // For admin/manager, use the existing lease service
        const statsData = await leaseService.getLeaseStats();
        setStats(statsData);
      }
    } catch {
      // Silently fail for stats - not critical
    }
  };

  const handleSearch = useCallback((value: string) => {
    setIsSearching(true);
    setSearchTerm(value);
    setFilters((prev) => ({ ...prev, search: value, page: 1 }));
  }, []);

  const handleStatusFilter = (status: string) => {
    const newStatus = status === "all" ? undefined : (status as LeaseStatus);
    setFilters((prev) => ({
      ...prev,
      status: newStatus,
      page: 1,
    }));
  };

  const handleSort = (sortBy: string, sortOrder: "asc" | "desc") => {
    setFilters((prev) => ({ ...prev, sortBy, sortOrder, page: 1 }));
  };

  const handlePageChange = (page: number) => {
    setFilters((prev) => ({ ...prev, page }));
  };
  const handlePageSizeChange = (newLimit: number) => {
    setFilters((prev) => ({ ...prev, limit: newLimit, page: 1 }));
  };

  useEffect(() => {
    if (status === "authenticated" && session?.user && isTenant) {
      router.replace("/dashboard/leases/my-leases");
    }
  }, [status, session, isTenant, router]);

  // Initial load effect - runs once on mount
  useEffect(() => {
    fetchLeases(filters, true); // Show full loading on initial load
    fetchStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Effect to refetch when filters change (but not on initial mount)
  useEffect(() => {
    if (!isInitialLoad) {
      fetchLeases(filters, false); // Don't show full loading during search
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  // Show loading while checking authentication
  if (status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-32 w-32 border-b-2 border-primary"></div>
      </div>
    );
  }

  // Don't render anything for tenants (they'll be redirected)
  if (session?.user && isTenant) {
    return null;
  }

  const handleLeaseUpdate = () => {
    fetchLeases(filters, false);
    fetchStats();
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
      header: t("leases.table.tenant"),
      cell: (lease) => (
        <LeaseTenantCell
          tenant={lease.tenantId}
          unknownTenant={t("leases.labels.unknownTenant")}
          noEmail={t("leases.labels.noEmail")}
        />
      ),
    },
    {
      id: "status",
      header: t("leases.table.status"),
      cell: (lease) => (
        <StatusBadge
          status={lease.status}
          label={t(`leases.status.${lease.status}`)}
        />
      ),
      visibility: "md",
    },
    {
      id: "rentAmount",
      header: t("leases.table.rentAmount"),
      visibility: "lg",
      cell: (lease) => (
        <div>
          <div className="font-medium">
            {formatCurrency(lease.unit?.rentAmount || lease.terms?.rentAmount)}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("leases.labels.perMonth")}
          </div>
        </div>
      ),
    },
    {
      id: "startDate",
      header: t("leases.table.startDate"),
      visibility: "xl",
      cell: (lease) => (
        <div className="text-sm">
          {new Date(lease.startDate).toLocaleDateString()}
        </div>
      ),
    },
    {
      id: "endDate",
      header: t("leases.table.endDate"),
      visibility: "xl",
      cell: (lease) => (
        <div className="text-sm">
          {new Date(lease.endDate).toLocaleDateString()}
        </div>
      ),
    },
    {
      id: "daysRemaining",
      header: t("leases.table.daysRemaining"),
      visibility: "lg",
      cell: (lease) => {
        const daysRemaining = leaseService.getDaysRemaining(lease.endDate);
        return (
          <div
            className={`text-sm font-medium ${
              daysRemaining < 0
                ? "text-red-600"
                : daysRemaining <= 30
                ? "text-orange-600"
                : "text-green-600"
            }`}
          >
            {daysRemaining < 0
              ? t("leases.labels.expired")
              : t("leases.labels.days", { values: { days: daysRemaining } })}
          </div>
        );
      },
    },
    {
      id: "actions",
      header: t("leases.table.actions"),
      align: "right",
      cell: (lease) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t("leases.table.actions")} ${lease.leaseNumber}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={() => router.push(`/dashboard/leases/${lease._id}`)}
            >
              <Eye className="h-4 w-4 mr-2" />
              {t("leases.actions.viewDetails")}
            </DropdownMenuItem>
            {/* Editable for the lease's whole working life (draft → active).
                Ended leases are records, not drafts, so they drop the option
                rather than offering an edit the API will refuse. */}
            {!isTenant && canEditLease(lease.status) && (
              <DropdownMenuItem
                onClick={() =>
                  router.push(`/dashboard/leases/${lease._id}/edit`)
                }
              >
                <Edit className="h-4 w-4 mr-2" />
                {t("leases.actions.editLease")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() =>
                router.push(`/dashboard/leases/invoices?leaseId=${lease._id}`)
              }
            >
              <FileText className="h-4 w-4 mr-2" />
              {t("leases.actions.viewInvoice")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {/* Any lease that has not already ended can be terminated —
                active, expired, and pending alike. Terminating preserves the
                financial history; deleting is the destructive one. */}
            {canTerminateLease(lease.status) && (
              <DropdownMenuItem
                onClick={() => {
                  setLeaseToTerminate(lease);
                  setShowTerminateDialog(true);
                }}
                className="text-orange-600 focus:text-orange-600"
              >
                <XCircle className="h-4 w-4 mr-2" />
                {t("leases.actions.terminate")}
              </DropdownMenuItem>
            )}

            {/* Archived view: allow restoring */}
            {filters.archived && (
              <DropdownMenuItem onClick={() => handleUnarchiveLease(lease)}>
                <ArchiveRestore className="h-4 w-4 mr-2" />
                {t("leases.actions.unarchive")}
              </DropdownMenuItem>
            )}

            {/* Ended leases (not archived view) can be archived to declutter */}
            {!filters.archived && canArchiveLease(lease.status) && (
              <DropdownMenuItem onClick={() => handleArchiveLease(lease)}>
                <Archive className="h-4 w-4 mr-2" />
                {t("leases.actions.archive")}
              </DropdownMenuItem>
            )}

            {/* Drafts and ended leases can be deleted. A live lease still holds
                its unit, so it has to be terminated first — the API enforces
                the same rule, this just avoids offering a doomed action. */}
            {canDelete && canDeleteLease(lease.status) && (
              <DeleteConfirmationDialog
                itemName={
                  `${
                    lease.propertyId?.name ||
                    t("leases.labels.propertyNotAvailable")
                  } - ` +
                  `${
                    lease.tenantId?.firstName && lease.tenantId?.lastName
                      ? `${lease.tenantId.firstName} ${lease.tenantId.lastName}`
                      : t("leases.labels.unknownTenant")
                  }`
                }
                itemType="lease"
                extraWarning={
                  lease.status === LeaseStatus.DRAFT
                    ? undefined
                    : t("leases.dialog.delete.endedLeaseWarning")
                }
                onConfirm={() => handleLeaseDelete(lease)}
                loading={isDeleting}
              >
                <DropdownMenuItem
                  onSelect={(e) => e.preventDefault()}
                  className="text-destructive"
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  {t("leases.actions.delete")}
                </DropdownMenuItem>
              </DeleteConfirmationDialog>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];

  const handleLeaseDelete = async (lease: LeaseResponse) => {
    try {
      setIsDeleting(true);
      const cascade = await leaseService.deleteLease(lease._id);
      const swept =
        (cascade?.invoices ?? 0) +
        (cascade?.payments ?? 0) +
        (cascade?.deposits ?? 0) +
        (cascade?.documents ?? 0);
      showSimpleSuccess(
        "Lease Deleted",
        swept > 0
          ? t("leases.toasts.deleteSuccessWithRecords", {
              values: { count: swept },
            })
          : t("leases.toasts.deleteSuccess")
      );
      // Refetch rather than splice: the delete also removed dependent records,
      // and pagination/stats have to come from the server to stay truthful.
      fetchLeases(filters, false);
      fetchStats();
    } catch (error) {
      showSimpleError(
        "Delete Failed",
        error instanceof Error ? error.message : t("leases.toasts.deleteError")
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const handleLeaseTerminated = () => {
    // Refetch rather than patching the row: the previous status decides which
    // stat buckets move, and scheduled terminations don't change status at all
    // — the server is the only party that knows what actually happened.
    setLeaseToTerminate(null);
    fetchLeases(filters, false);
    fetchStats();
  };

  const handleArchiveLease = async (lease: LeaseResponse) => {
    try {
      await leaseService.archiveLease(lease._id);
      showSimpleSuccess(
        "Lease Archived",
        "Lease archived. It's hidden from the list but kept for your records."
      );
      // Refetch instead of splicing: the row leaves this view, so the page's
      // total and pagination have to be recomputed server-side.
      fetchLeases(filters, false);
    } catch (error) {
      showSimpleError(
        "Archive Failed",
        error instanceof Error ? error.message : "Failed to archive lease"
      );
    }
  };

  const handleUnarchiveLease = async (lease: LeaseResponse) => {
    try {
      await leaseService.unarchiveLease(lease._id);
      showSimpleSuccess("Lease Restored", "Lease restored to the active list.");
      fetchLeases(filters, false);
    } catch (error) {
      showSimpleError(
        "Restore Failed",
        error instanceof Error ? error.message : "Failed to restore lease"
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("leases.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("leases.header.subtitle")}
          </p>
        </div>
        <Button size="sm" onClick={() => router.push("/dashboard/leases/new")}>
          <Plus className="mr-2 h-4 w-4" />
          {t("leases.actions.createLease")}
        </Button>
      </div>

      {/* Stats Cards */}
      <AnalyticsCardGrid className="md:grid-cols-3 lg:grid-cols-6">
        <AnalyticsCard
          title={t("leases.stats.total")}
          value={stats.total}
          icon={FileText}
          iconColor="primary"
        />

        <AnalyticsCard
          title={t("leases.stats.active")}
          value={stats.active}
          icon={CheckCircle}
          iconColor="success"
        />

        <AnalyticsCard
          title={t("leases.stats.pending")}
          value={stats.pending + stats.pendingSignature}
          icon={Clock}
          iconColor="warning"
        />

        <AnalyticsCard
          title={t("leases.stats.expired")}
          value={stats.expired}
          icon={XCircle}
          iconColor="error"
        />

        <AnalyticsCard
          title={t("leases.stats.terminated")}
          value={stats.terminated}
          icon={XCircle}
          iconColor="error"
        />

        <AnalyticsCard
          title={t("leases.stats.expiring")}
          value={stats.expiring30}
          icon={AlertTriangle}
          iconColor="warning"
        />
      </AnalyticsCardGrid>

      {/* Leases Display with Integrated Filters */}
      <Card className="gap-2">
        <CardHeader>
          {/* Main Header */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-100 dark:border-blue-800">
                <FileText className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t("leases.header.title")}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t("leases.header.subtitle")}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {/* View Mode Toggle */}
              <div className="flex items-center border rounded-lg p-1 w-full sm:w-auto">
                <Button
                  variant={viewMode === "cards" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("cards")}
                  className="h-8 flex-1 sm:flex-none sm:px-3"
                >
                  <Grid3X3 className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "table" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("table")}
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
              placeholder={t("leases.filters.searchPlaceholder")}
              initialValue={searchTerm}
              debounceDelay={300}
              onSearch={handleSearch}
              isLoading={isSearching}
              className="flex-1 min-w-0"
              ariaLabel="Search leases"
            />

            {/* Filter Controls */}
            <div className="flex flex-wrap items-center gap-3">
              {/* Status Filter */}
              <Select
                value={filters.status || "all"}
                onValueChange={handleStatusFilter}
              >
                <SelectTrigger className="w-[140px] h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("leases.filters.status")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("leases.filters.allStatus")}
                  </SelectItem>
                  <SelectItem value="draft">
                    {t("leases.status.draft")}
                  </SelectItem>
                  <SelectItem value="pending">
                    {t("leases.status.pending")}
                  </SelectItem>
                  <SelectItem value="active">
                    {t("leases.status.active")}
                  </SelectItem>
                  <SelectItem value="expired">
                    {t("leases.status.expired")}
                  </SelectItem>
                  <SelectItem value="terminated">
                    {t("leases.status.terminated")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {/* Archived toggle */}
              <Button
                variant={filters.archived ? "default" : "outline"}
                className="h-10"
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    archived: !prev.archived,
                    page: 1,
                  }))
                }
              >
                <Archive className="h-4 w-4 mr-2" />
                {filters.archived
                  ? t("leases.actions.viewActive")
                  : t("leases.actions.viewArchived")}
              </Button>

              {/* Sort */}
              <Select
                value={`${filters.sortBy}-${filters.sortOrder}`}
                onValueChange={(value) => {
                  const [sortBy, sortOrder] = value.split("-");
                  handleSort(sortBy, sortOrder as "asc" | "desc");
                }}
              >
                <SelectTrigger className="w-[140px] h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("leases.filters.sort")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="createdAt-desc">
                    {t("leases.sort.newestFirst")}
                  </SelectItem>
                  <SelectItem value="createdAt-asc">
                    {t("leases.sort.oldestFirst")}
                  </SelectItem>
                  <SelectItem value="startDate-desc">
                    {t("leases.sort.startDateLatest")}
                  </SelectItem>
                  <SelectItem value="endDate-asc">
                    {t("leases.sort.endDateSoonest")}
                  </SelectItem>
                  <SelectItem value="terms.rentAmount-desc">
                    {t("leases.sort.rentHighToLow")}
                  </SelectItem>
                  <SelectItem value="terms.rentAmount-asc">
                    {t("leases.sort.rentLowToHigh")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {/* Clear Filters */}
              {(searchTerm || filters.status) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchTerm("");
                    setFilters((prev) => ({
                      page: 1,
                      limit: prev.limit ?? 12,
                      search: "",
                      status: undefined,
                      sortBy: "createdAt",
                      sortOrder: "desc",
                      // Clearing filters must not silently drop the user out of
                      // the archived view they explicitly switched into.
                      archived: prev.archived,
                    }));
                  }}
                  className="h-10 px-3 text-gray-500 hover:text-gray-700"
                >
                  <X className="h-4 w-4 mr-1" />
                  {t("leases.filters.clear") || "Clear"}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {viewMode === "cards" ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {loading ? (
                [...Array(6)].map((_, i) => (
                  <Card key={i} className="hover:shadow-md transition-shadow">
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="space-y-1 flex-1">
                          <div className="flex items-center gap-2">
                            <Skeleton className="h-5 w-5 rounded" />
                            <Skeleton className="h-5 w-32" />
                          </div>
                          <div className="flex items-center gap-1">
                            <Skeleton className="h-4 w-24" />
                            <span>•</span>
                            <Skeleton className="h-4 w-20" />
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Skeleton className="h-6 w-16 rounded-full" />
                          <Skeleton className="h-8 w-8 rounded" />
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-10 w-10 rounded-full" />
                        <div className="space-y-1">
                          <Skeleton className="h-4 w-24" />
                          <Skeleton className="h-3 w-32" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <Skeleton className="h-3 w-16" />
                          <Skeleton className="h-4 w-20" />
                        </div>
                        <div className="space-y-1">
                          <Skeleton className="h-3 w-12" />
                          <Skeleton className="h-4 w-16" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <Skeleton className="h-3 w-14" />
                          <Skeleton className="h-4 w-18" />
                        </div>
                        <div className="space-y-1">
                          <Skeleton className="h-3 w-12" />
                          <Skeleton className="h-4 w-16" />
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-2">
                        <Skeleton className="h-6 w-20 rounded-full" />
                        <Skeleton className="h-8 w-20 rounded" />
                      </div>
                    </CardContent>
                  </Card>
                ))
              ) : leases.length === 0 ? (
                <div className="col-span-full text-center py-8">
                  <div className="text-muted-foreground">
                    {filters.search || filters.status
                      ? t("leases.empty.noMatches")
                      : t("leases.empty.noLeases")}
                  </div>
                </div>
              ) : (
                leases.map((lease) => (
                  <LeaseCard
                    key={lease._id}
                    lease={lease}
                    onUpdate={handleLeaseUpdate}
                    // onDelete={handleLeaseDelete}
                  />
                ))
              )}
            </div>
          ) : (
            <DataTable<LeaseResponse>
              columns={leaseColumns}
              data={leases}
              loading={loading}
              loadingConfig={{
                rows: 6,
                columnSkeletons: {
                  leaseNumber: <Skeleton className="h-4 w-28" />,
                  property: (
                    <div className="flex items-center space-x-3">
                      <Skeleton className="h-8 w-8 rounded-full" />
                      <div className="space-y-1">
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-3 w-32" />
                      </div>
                    </div>
                  ),
                  unit: <Skeleton className="h-4 w-12" />,
                  tenant: (
                    <div className="flex items-center space-x-3">
                      <Skeleton className="h-8 w-8 rounded-full" />
                      <div className="space-y-1">
                        <Skeleton className="h-4 w-20" />
                        <Skeleton className="h-3 w-16" />
                      </div>
                    </div>
                  ),
                  status: <Skeleton className="h-6 w-16 rounded-full" />,
                  rentAmount: (
                    <div className="space-y-1">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-3 w-12" />
                    </div>
                  ),
                  startDate: <Skeleton className="h-4 w-16" />,
                  endDate: <Skeleton className="h-4 w-20" />,
                  daysRemaining: <Skeleton className="h-4 w-20" />,
                  actions: <Skeleton className="h-8 w-8 rounded" />,
                },
              }}
              getRowKey={(lease) => lease._id}
              onRowClick={(lease) =>
                router.push(`/dashboard/leases/${lease._id}`)
              }
              emptyState={{
                icon: <FileText className="h-8 w-8 text-gray-400" />,
                title: t("leases.empty.noLeases"),
                description: t("leases.empty.noLeasesDescription"),
                action: (
                  <Button onClick={() => router.push("/dashboard/leases/new")}>
                    <Plus className="mr-2 h-4 w-4" />
                    {t("leases.actions.createLease")}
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
              pageSize={filters.limit ?? 12}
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

      {/* Terminate Lease Dialog */}
      <TerminateLeaseDialog
        lease={leaseToTerminate}
        open={showTerminateDialog}
        onOpenChange={(open) => {
          setShowTerminateDialog(open);
          if (!open) setLeaseToTerminate(null);
        }}
        onTerminated={handleLeaseTerminated}
      />
    </div>
  );
}
