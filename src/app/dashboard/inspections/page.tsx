"use client";

import Link from "next/link";
import { toast } from "sonner";
import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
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
  ClipboardCheck,
  Plus,
  Search,
  Calendar,
  CheckCircle,
  Clock,
  Eye,
  X,
  Grid3X3,
  List,
  AlertCircle,
  Play,
  Ban,
  Edit,
  MoreHorizontal,
  Trash2,
  Loader2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InspectionType } from "@/types";
import { GlobalPagination } from "@/components/ui/global-pagination";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { useViewPreferencesStore } from "@/stores/view-preferences.store";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

interface InspectionWithPopulated {
  _id: string;
  type: string;
  status: string;
  scheduledDate: string;
  completedDate?: string;
  overallCondition?: string;
  notes?: string;
  items: Array<{
    room: string;
    item: string;
    condition: string;
    notes?: string;
    requiresAttention: boolean;
  }>;
  photos: string[];
  createdAt: string;
  updatedAt: string;
  property: {
    _id: string;
    name: string;
    address: {
      street: string;
      city: string;
      state: string;
    };
  };
  tenant?: {
    user: {
      _id: string;
      firstName: string;
      lastName: string;
      email: string;
    };
  };
  inspector: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
}

export default function InspectionsPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const { isCompanyStaff } = useAuthorization();
  const { t, formatDate: formatLocalizedDate } = useLocalizationContext();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL_STATUSES");
  const [typeFilter, setTypeFilter] = useState<string>("ALL_TYPES");
  const [conditionFilter, setConditionFilter] =
    useState<string>("ALL_CONDITIONS");
  const viewMode = useViewPreferencesStore((state) => state.inspectionsView);
  const setViewMode = useViewPreferencesStore(
    (state) => state.setInspectionsView,
  );
  // Holds ONE page of results. This page used to walk every page of the API
  // into the browser and filter/sort/slice the whole collection in React; the
  // server now does all three.
  const [inspections, setInspections] = useState<InspectionWithPopulated[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [stats, setStats] = useState({
    scheduled: 0,
    inProgress: 0,
    completed: 0,
    cancelled: 0,
    total: 0,
    itemsNeedingAttention: 0,
  });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);

  // Row actions. The target is held in state so the confirm dialogs live once
  // at page level instead of one dialog instance per rendered row.
  const [cancelTarget, setCancelTarget] =
    useState<InspectionWithPopulated | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<InspectionWithPopulated | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  // Redirect non-admin/manager users
  useEffect(() => {
    if (session && !isCompanyStaff) {
      toast.info(t("inspections.toasts.accessDenied"));
      router.push("/dashboard");
    }
  }, [session, isCompanyStaff, router, t]);

  // Typing shouldn't fire a request per keystroke now that search is a database
  // query rather than an array filter.
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 350);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Any change to what is being asked for returns the operator to page 1 —
  // page 7 of the previous result set is meaningless against a new one.
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, statusFilter, typeFilter, conditionFilter, pageSize]);

  const fetchInspections = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams({
        page: String(currentPage),
        limit: String(pageSize),
        sortBy: "scheduledDate",
        sortOrder: "desc",
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (statusFilter !== "ALL_STATUSES") params.set("status", statusFilter);
      if (typeFilter !== "ALL_TYPES") params.set("type", typeFilter);
      if (conditionFilter !== "ALL_CONDITIONS") {
        params.set("overallCondition", conditionFilter);
      }

      const response = await fetch(`/api/inspections?${params.toString()}`);
      const json = await response.json();

      if (!response.ok) {
        throw new Error(json?.error || t("inspections.toasts.failedToLoad"));
      }

      setInspections(Array.isArray(json?.data) ? json.data : []);
      setTotalItems(Number(json?.pagination?.total ?? 0));
      setTotalPages(Math.max(1, Number(json?.pagination?.totalPages ?? 1)));
    } catch (err: any) {
      const errorMessage = err?.message || t("inspections.toasts.failedToLoad");
      setError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  }, [
    currentPage,
    pageSize,
    debouncedSearch,
    statusFilter,
    typeFilter,
    conditionFilter,
    t,
  ]);

  // Counts span the whole collection, so they come from their own aggregation
  // rather than from the rows on screen. Kept separate from fetchInspections so
  // paging through results doesn't recompute them.
  const fetchStats = useCallback(async () => {
    try {
      const response = await fetch("/api/inspections/stats");
      const json = await response.json();
      if (response.ok && json?.data) setStats(json.data);
    } catch {
      // Non-fatal: the table is the page, the cards are decoration.
    }
  }, []);

  useEffect(() => {
    if (session && isCompanyStaff) fetchInspections();
  }, [session, isCompanyStaff, fetchInspections]);

  useEffect(() => {
    if (session && isCompanyStaff) fetchStats();
  }, [session, isCompanyStaff, fetchStats]);

  const refreshAfterMutation = useCallback(async () => {
    await Promise.all([fetchInspections(), fetchStats()]);
  }, [fetchInspections, fetchStats]);

  // Mirrors the gating on the detail page and in the API, so the menu never
  // offers a transition the server will refuse.
  const canEdit = (status: string) =>
    status !== "completed" && status !== "cancelled";
  const canCancel = (status: string) =>
    status !== "completed" && status !== "cancelled";
  const canDelete = (status: string) => status !== "completed";

  const handleCancelInspection = async () => {
    if (!cancelTarget) return;

    try {
      setActionLoading(true);
      const response = await fetch(`/api/inspections/${cancelTarget._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result?.error || t("inspections.details.toasts.actionFailed"),
        );
      }

      toast.success(t("inspections.details.toasts.actionSuccess"));
      setCancelTarget(null);
      await refreshAfterMutation();
    } catch (err: any) {
      toast.error(err?.message || t("inspections.details.toasts.actionFailed"));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteInspection = async () => {
    if (!deleteTarget) return;

    try {
      setActionLoading(true);
      const response = await fetch(`/api/inspections/${deleteTarget._id}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const result = await response.json();
        throw new Error(
          result?.error || t("inspections.details.toasts.deleteFailed"),
        );
      }

      toast.success(t("inspections.details.toasts.deleteSuccess"));
      setDeleteTarget(null);
      await refreshAfterMutation();
    } catch (err: any) {
      toast.error(err?.message || t("inspections.details.toasts.deleteFailed"));
    } finally {
      setActionLoading(false);
    }
  };

  // Four conditions need four distinguishable badges. "excellent" and "fair"
  // both mapped to `secondary`, so the best and second-worst grades rendered
  // identically; `fair` now carries its own warning treatment.
  const getConditionColor = (condition: string) => {
    switch (condition) {
      case "excellent":
        return "default";
      case "good":
        return "secondary";
      case "fair":
        return "warning";
      case "poor":
        return "destructive";
      default:
        return "outline";
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case InspectionType.MOVE_IN:
        return t("inspections.types.moveIn");
      case InspectionType.MOVE_OUT:
        return t("inspections.types.moveOut");
      case InspectionType.ROUTINE:
        return t("inspections.types.routine");
      case InspectionType.MAINTENANCE:
        return t("inspections.types.maintenance");
      default:
        return type;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case "scheduled":
        return t("inspections.status.scheduled");
      case "in_progress":
        return t("inspections.status.inProgress");
      case "completed":
        return t("inspections.status.completed");
      case "cancelled":
        return t("inspections.status.cancelled");
      default:
        return status || t("inspections.labels.naLower");
    }
  };

  const getConditionLabel = (condition: string) => {
    switch (condition) {
      case "excellent":
        return t("inspections.conditions.excellent");
      case "good":
        return t("inspections.conditions.good");
      case "fair":
        return t("inspections.conditions.fair");
      case "poor":
        return t("inspections.conditions.poor");
      default:
        return condition || t("inspections.labels.na");
    }
  };

  const formatDate = (date: string | undefined) => {
    if (!date) return t("inspections.labels.na");
    try {
      return formatLocalizedDate(date, { format: "medium" });
    } catch {
      return t("inspections.labels.na");
    }
  };

  // The server returns exactly the rows to show, already filtered and sorted
  // by scheduledDate desc — no client-side pass remains.
  const visibleInspections = inspections;

  const hasActiveFilters =
    Boolean(searchTerm) ||
    statusFilter !== "ALL_STATUSES" ||
    typeFilter !== "ALL_TYPES" ||
    conditionFilter !== "ALL_CONDITIONS";

  // Deleting the last row of the final page leaves currentPage past the end;
  // step back rather than stranding the operator on an empty page.
  useEffect(() => {
    if (!loading && currentPage > totalPages) setCurrentPage(totalPages);
  }, [loading, currentPage, totalPages]);

  // A selection is only meaningful for rows currently on screen — paging or
  // re-filtering invalidates it.
  useEffect(() => {
    setSelectedIds((previous) =>
      previous.filter((id) =>
        inspections.some((inspection) => inspection._id === id),
      ),
    );
  }, [inspections]);

  const handlePageChange = (page: number) => setCurrentPage(page);
  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    setCurrentPage(1);
  };

  const clearFilters = () => {
    setSearchTerm("");
    setStatusFilter("ALL_STATUSES");
    setTypeFilter("ALL_TYPES");
    setConditionFilter("ALL_CONDITIONS");
  };

  // Bulk delete. The API refuses completed inspections outright, so they are
  // never selectable — otherwise the whole batch would 409 on one bad row.
  const selectableRows = visibleInspections.filter((inspection) =>
    canDelete(inspection?.status ?? ""),
  );

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;

    try {
      setActionLoading(true);
      const response = await fetch(
        `/api/inspections?ids=${selectedIds.join(",")}`,
        { method: "DELETE" },
      );
      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result?.error || t("inspections.details.toasts.deleteFailed"),
        );
      }

      toast.success(t("inspections.details.toasts.deleteSuccess"));
      setSelectedIds([]);
      setShowBulkDeleteDialog(false);
      await refreshAfterMutation();
    } catch (err: any) {
      toast.error(err?.message || t("inspections.details.toasts.deleteFailed"));
    } finally {
      setActionLoading(false);
    }
  };

  // DataTable columns
  const inspectionColumns: DataTableColumn<InspectionWithPopulated>[] = [
    {
      id: "type",
      header: t("inspections.table.headers.type"),
      cell: (inspection) => (
        <Badge variant="outline" className="capitalize text-xs">
          {getTypeLabel(inspection?.type ?? "")}
        </Badge>
      ),
    },
    {
      id: "property",
      header: t("inspections.table.headers.property"),
      cell: (inspection) => (
        <Link
          href={`/dashboard/properties/${inspection?.property?._id}`}
          className="group inline-flex flex-col text-foreground transition-colors"
        >
          <div className="font-medium text-sm truncate transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
            {inspection?.property?.name || t("inspections.labels.na")}
          </div>
          <div className="text-xs text-muted-foreground truncate">
            {inspection?.property?.address?.city || t("inspections.labels.na")},{" "}
            {inspection?.property?.address?.state || ""}
          </div>
        </Link>
      ),
    },
    {
      id: "tenant",
      header: t("inspections.table.headers.tenant"),
      visibility: "lg" as const,
      cell: (inspection) =>
        inspection?.tenant ? (
          <Link
            href={`/dashboard/tenants/${inspection.tenant.user._id}`}
            className="group inline-flex text-sm truncate text-foreground transition-colors"
          >
            <span className="transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
              {inspection.tenant.user.firstName} {inspection.tenant.user.lastName}
            </span>
          </Link>
        ) : (
          <span className="text-muted-foreground text-sm">-</span>
        ),
    },
    {
      id: "inspector",
      header: t("inspections.table.headers.inspector"),
      visibility: "lg" as const,
      cell: (inspection) => (
        <div className="text-sm truncate">
          {inspection?.inspector?.firstName || t("inspections.labels.na")}{" "}
          {inspection?.inspector?.lastName || ""}
        </div>
      ),
    },
    {
      id: "scheduledDate",
      header: t("inspections.table.headers.scheduled"),
      cell: (inspection) => (
        <div className="flex items-center gap-1 text-xs">
          <Calendar className="h-3 w-3 text-muted-foreground" />
          <span>{formatDate(inspection?.scheduledDate)}</span>
        </div>
      ),
    },
    {
      id: "status",
      header: t("inspections.table.headers.status"),
      cell: (inspection) => (
        <StatusBadge
          status={inspection?.status}
          label={getStatusLabel(inspection?.status ?? "")}
        />
      ),
    },
    {
      id: "condition",
      header: t("inspections.table.headers.condition"),
      visibility: "xl" as const,
      cell: (inspection) =>
        inspection.overallCondition ? (
          <Badge
            variant={getConditionColor(inspection.overallCondition) as any}
            className="capitalize text-xs"
          >
            {getConditionLabel(inspection.overallCondition)}
          </Badge>
        ) : (
          <span className="text-muted-foreground text-xs">-</span>
        ),
    },
    {
      id: "items",
      header: t("inspections.table.headers.items"),
      visibility: "xl" as const,
      cell: (inspection) => {
        const attentionCount = (inspection?.items ?? []).filter(
          (i) => i.requiresAttention,
        ).length;
        return (
          <div className="text-sm">
            <span>{inspection?.items?.length ?? 0}</span>
            {attentionCount > 0 && (
              <span className="text-red-600 ml-1">
                ({t("inspections.labels.issueCount", { values: { count: attentionCount } })})
              </span>
            )}
          </div>
        );
      },
    },
    {
      id: "actions",
      header: t("inspections.table.headers.actions"),
      align: "right" as const,
      cell: (inspection) => {
        const status = inspection?.status ?? "";

        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${t("inspections.table.headers.actions")} — ${
                  getTypeLabel(inspection?.type ?? "")
                } ${inspection?.property?.name ?? ""}`.trim()}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                {t("inspections.table.headers.actions")}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() =>
                  router.push(`/dashboard/inspections/${inspection._id}`)
                }
              >
                <Eye className="h-4 w-4 mr-2" />
                {t("inspections.actions.viewDetails")}
              </DropdownMenuItem>
              {canEdit(status) && (
                <DropdownMenuItem
                  onClick={() =>
                    router.push(`/dashboard/inspections/${inspection._id}/edit`)
                  }
                >
                  <Edit className="h-4 w-4 mr-2" />
                  {t("inspections.details.actions.editInspection")}
                </DropdownMenuItem>
              )}
              {canCancel(status) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setCancelTarget(inspection)}
                    className="text-orange-600"
                  >
                    <Ban className="h-4 w-4 mr-2" />
                    {t("inspections.details.actions.cancelInspection")}
                  </DropdownMenuItem>
                </>
              )}
              {canDelete(status) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setDeleteTarget(inspection)}
                    className="text-red-600"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    {t("inspections.details.actions.deleteInspection")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  if (error) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("inspections.header.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t("inspections.errorHeader.subtitle")}
            </p>
          </div>
          <Link href="/dashboard/inspections/new">
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              {t("inspections.actions.scheduleInspection")}
            </Button>
          </Link>
        </div>
        <div className="flex flex-col items-center justify-center min-h-[400px] space-y-4">
          <AlertCircle className="h-12 w-12 text-muted-foreground" />
          <h2 className="text-xl font-semibold">
            {t("inspections.error.failedToLoadTitle")}
          </h2>
          <p className="text-muted-foreground text-center">{error}</p>
          <Button onClick={fetchInspections}>{t("inspections.actions.tryAgain")}</Button>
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
            {t("inspections.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("inspections.header.subtitle")}
          </p>
        </div>
        <div className="flex items-center space-x-2">
          <Link href="/dashboard/inspections/new">
            <Button size="sm">
              <Plus className="h-4 w-4" />
              {t("inspections.actions.scheduleInspection")}
            </Button>
          </Link>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card className="gap-0">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {t("inspections.stats.scheduled.title")}
            </CardTitle>
            <Clock className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-600">
              {stats.scheduled}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("inspections.stats.scheduled.description")}
            </p>
          </CardContent>
        </Card>
        <Card className="gap-0">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {t("inspections.stats.inProgress.title")}
            </CardTitle>
            <Play className="h-4 w-4 text-yellow-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-yellow-600">
              {stats.inProgress}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("inspections.stats.inProgress.description")}
            </p>
          </CardContent>
        </Card>
        <Card className="gap-0">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {t("inspections.stats.completed.title")}
            </CardTitle>
            <CheckCircle className="h-4 w-4 text-green-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">
              {stats.completed}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("inspections.stats.completed.description")}
            </p>
          </CardContent>
        </Card>
        <Card className="gap-0">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              {t("inspections.stats.needsAttention.title")}
            </CardTitle>
            <AlertCircle className="h-4 w-4 text-red-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-600">
              {stats.itemsNeedingAttention}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("inspections.stats.needsAttention.description")}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Inspections List */}
      <Card className="gap-2">
        <CardHeader>
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-100 dark:border-blue-800">
                <ClipboardCheck className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {t("inspections.panel.title", {
                    values: { count: totalItems },
                  })}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {t("inspections.panel.subtitle")}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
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

          {/* Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center gap-4 p-4 bg-gray-50/50 dark:bg-gray-800/50 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
              <Input
                placeholder={t("inspections.filters.searchPlaceholder")}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-10 h-10 border-gray-200 dark:border-gray-700 focus:border-blue-400 dark:focus:border-blue-500 focus:ring-1 focus:ring-blue-400 dark:focus:ring-blue-500 bg-white dark:bg-gray-800"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-10 w-[140px] border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("inspections.filters.status")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_STATUSES">
                    {t("inspections.filters.options.allStatuses")}
                  </SelectItem>
                  <SelectItem value="scheduled">
                    {t("inspections.status.scheduled")}
                  </SelectItem>
                  <SelectItem value="in_progress">
                    {t("inspections.status.inProgress")}
                  </SelectItem>
                  <SelectItem value="completed">
                    {t("inspections.status.completed")}
                  </SelectItem>
                  <SelectItem value="cancelled">
                    {t("inspections.status.cancelled")}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="h-10 w-[140px] border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("inspections.filters.type")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_TYPES">
                    {t("inspections.filters.options.allTypes")}
                  </SelectItem>
                  <SelectItem value={InspectionType.MOVE_IN}>
                    {t("inspections.types.moveIn")}
                  </SelectItem>
                  <SelectItem value={InspectionType.MOVE_OUT}>
                    {t("inspections.types.moveOut")}
                  </SelectItem>
                  <SelectItem value={InspectionType.ROUTINE}>
                    {t("inspections.types.routine")}
                  </SelectItem>
                  <SelectItem value={InspectionType.MAINTENANCE}>
                    {t("inspections.types.maintenance")}
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={conditionFilter}
                onValueChange={setConditionFilter}
              >
                <SelectTrigger className="h-10 w-[140px] border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue placeholder={t("inspections.filters.condition")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_CONDITIONS">
                    {t("inspections.filters.options.allConditions")}
                  </SelectItem>
                  <SelectItem value="excellent">
                    {t("inspections.conditions.excellent")}
                  </SelectItem>
                  <SelectItem value="good">
                    {t("inspections.conditions.good")}
                  </SelectItem>
                  <SelectItem value="fair">
                    {t("inspections.conditions.fair")}
                  </SelectItem>
                  <SelectItem value="poor">
                    {t("inspections.conditions.poor")}
                  </SelectItem>
                </SelectContent>
              </Select>

              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilters}
                  className="h-10 px-3 text-gray-500 hover:text-gray-700"
                >
                  <X className="h-4 w-4 mr-1" />
                  {t("inspections.actions.clear")}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {selectedIds.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-800 dark:bg-blue-900/30">
              <span className="text-sm font-medium">
                {t("inspections.bulk.selectedCount", {
                  values: { count: selectedIds.length },
                })}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds([])}
                  disabled={actionLoading}
                >
                  {t("inspections.bulk.clearSelection")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setShowBulkDeleteDialog(true)}
                  disabled={actionLoading}
                >
                  <Trash2 className="h-4 w-4 mr-2" />
                  {t("inspections.bulk.deleteSelected")}
                </Button>
              </div>
            </div>
          )}

          {viewMode === "table" ? (
            <div className="hidden md:block max-w-full">
              <DataTable<InspectionWithPopulated>
                columns={inspectionColumns}
                data={visibleInspections}
                getRowKey={(inspection) => inspection._id}
                loading={loading}
                selection={{
                  enabled: true,
                  selectedIds,
                  getRowId: (inspection) => inspection._id,
                  // Completed inspections are records, not drafts — the API
                  // rejects deleting them, so they cannot join a batch.
                  isRowDisabled: (inspection) =>
                    !canDelete(inspection?.status ?? ""),
                  onSelectAll: (checked) =>
                    setSelectedIds(
                      checked ? selectableRows.map((row) => row._id) : [],
                    ),
                  onSelectRow: (id, checked) =>
                    setSelectedIds((previous) =>
                      checked
                        ? [...new Set([...previous, id])]
                        : previous.filter((selectedId) => selectedId !== id),
                    ),
                  selectAllLabel: t("inspections.bulk.selectAll"),
                  selectRowLabel: (inspection) =>
                    `${t("inspections.bulk.selectRow")} — ${
                      inspection?.property?.name ?? ""
                    }`.trim(),
                }}
                emptyState={{
                  icon: (
                    <ClipboardCheck className="h-12 w-12 text-muted-foreground" />
                  ),
                  title: t("inspections.empty.title"),
                  description: hasActiveFilters
                    ? t("inspections.empty.filteredDescription")
                    : t("inspections.empty.defaultDescription"),
                  action:
                    !searchTerm &&
                    statusFilter === "ALL_STATUSES" &&
                    typeFilter === "ALL_TYPES" &&
                    conditionFilter === "ALL_CONDITIONS" ? (
                      <Link href="/dashboard/inspections/new">
                        <Button>
                          <Plus className="mr-2 h-4 w-4" />
                          {t("inspections.actions.scheduleInspection")}
                        </Button>
                      </Link>
                    ) : undefined,
                }}
                striped
              />
            </div>
          ) : loading ? (
            // Cards mode had no loading branch at all: the grid mapped an empty
            // array while the empty state was gated behind !loading, so the
            // panel sat blank for the whole fetch.
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {visibleInspections.map((inspection) => {
                const attentionCount = (inspection?.items ?? []).filter(
                  (i) => i.requiresAttention,
                ).length;

                return (
                  <Card
                    key={inspection._id}
                    role="button"
                    tabIndex={0}
                    className="hover:shadow-md transition-shadow cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    onClick={() =>
                      router.push(`/dashboard/inspections/${inspection._id}`)
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        router.push(`/dashboard/inspections/${inspection._id}`);
                      }
                    }}
                  >
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between">
                        <div className="space-y-1 flex-1">
                          <CardTitle className="text-base">
                            {t("inspections.labels.typeInspection", {
                              values: {
                                type: getTypeLabel(inspection?.type ?? ""),
                              },
                            })}
                          </CardTitle>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-xs">
                              {getTypeLabel(inspection.type)}
                            </Badge>
                            <StatusBadge
                              status={inspection?.status}
                              label={getStatusLabel(inspection?.status ?? "")}
                            />
                          </div>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="pt-0 space-y-3">
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("inspections.table.headers.property")}
                          </div>
                          <div className="truncate">
                            {inspection?.property?.name || t("inspections.labels.na")}
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("inspections.table.headers.inspector")}
                          </div>
                          <div className="truncate">
                            {inspection?.inspector?.firstName || t("inspections.labels.na")}{" "}
                            {inspection?.inspector?.lastName || ""}
                          </div>
                        </div>
                        {inspection.tenant && (
                          <div>
                            <div className="font-medium text-muted-foreground">
                              {t("inspections.table.headers.tenant")}
                            </div>
                            <div className="truncate">
                              {inspection.tenant.user.firstName}{" "}
                              {inspection.tenant.user.lastName}
                            </div>
                          </div>
                        )}
                        <div>
                          <div className="font-medium text-muted-foreground">
                            {t("inspections.table.headers.items")}
                          </div>
                          <div>
                            {inspection?.items?.length ?? 0}
                            {attentionCount > 0 && (
                              <span className="text-red-600 ml-1">
                                ({t("inspections.labels.issueCount", {
                                  values: { count: attentionCount },
                                })})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {inspection.overallCondition && (
                        <Badge
                          variant={
                            getConditionColor(
                              inspection.overallCondition,
                            ) as any
                          }
                          className="capitalize text-xs"
                        >
                          {t("inspections.labels.conditionWithValue", {
                            values: {
                              condition: getConditionLabel(
                                inspection.overallCondition,
                              ),
                            },
                          })}
                        </Badge>
                      )}

                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {formatDate(inspection?.scheduledDate)}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {/* Mobile card view when table mode is selected. The DataTable above
              is hidden below md, and its loading/empty states go with it — so
              this branch has to render its own or mobile shows a blank panel. */}
          {viewMode === "table" && (
            <div className="md:hidden">
              {loading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : visibleInspections.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 space-y-3">
                  <ClipboardCheck className="h-10 w-10 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground text-center">
                    {hasActiveFilters
                      ? t("inspections.empty.filteredDescription")
                      : t("inspections.table.emptyMobile")}
                  </p>
                </div>
              ) : (
              <div className="space-y-4">
                {visibleInspections.map((inspection) => {
                  return (
                    <Card
                      key={inspection._id}
                      role="button"
                      tabIndex={0}
                      className="p-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      onClick={() =>
                        router.push(`/dashboard/inspections/${inspection._id}`)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          router.push(
                            `/dashboard/inspections/${inspection._id}`,
                          );
                        }
                      }}
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between">
                          <div className="space-y-1 flex-1">
                            <h3 className="font-medium">
                              {t("inspections.labels.typeInspection", {
                                values: {
                                  type: getTypeLabel(inspection?.type ?? ""),
                                },
                              })}
                            </h3>
                            <div className="flex items-center gap-2">
                              <StatusBadge
                                status={inspection?.status}
                                label={getStatusLabel(
                                  inspection?.status ?? "",
                                )}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-sm">
                          <div>
                            <span className="text-muted-foreground">
                              {t("inspections.table.headers.property")}:
                            </span>
                            <div className="truncate">
                              {inspection?.property?.name || t("inspections.labels.na")}
                            </div>
                          </div>
                          <div>
                            <span className="text-muted-foreground">
                              {t("inspections.table.headers.scheduled")}:
                            </span>
                            <div>{formatDate(inspection?.scheduledDate)}</div>
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
              )}
            </div>
          )}

          {viewMode !== "table" &&
            visibleInspections.length === 0 &&
            !loading && (
              <div className="flex flex-col items-center justify-center py-12 space-y-4">
                <ClipboardCheck className="h-12 w-12 text-muted-foreground" />
                <h3 className="text-lg font-semibold">
                  {t("inspections.empty.title")}
                </h3>
                <p className="text-muted-foreground text-center">
                  {hasActiveFilters
                    ? t("inspections.empty.filteredDescription")
                    : t("inspections.empty.cardsDefaultDescription")}
                </p>
                {!searchTerm &&
                  statusFilter === "ALL_STATUSES" &&
                  typeFilter === "ALL_TYPES" &&
                  conditionFilter === "ALL_CONDITIONS" && (
                    <Link href="/dashboard/inspections/new">
                      <Button>
                        <Plus className="mr-2 h-4 w-4" />
                        {t("inspections.actions.scheduleInspection")}
                      </Button>
                    </Link>
                  )}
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
              showingLabel={t("common.showing")}
              previousLabel={t("common.previous")}
              nextLabel={t("common.next")}
              pageLabel={t("common.page")}
              ofLabel={t("common.of")}
              itemsPerPageLabel={t("common.perPage")}
              disabled={loading}
            />
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={showBulkDeleteDialog}
        onOpenChange={(open) => !open && setShowBulkDeleteDialog(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inspections.bulk.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inspections.bulk.deleteDescription", {
                values: { count: selectedIds.length },
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel disabled={actionLoading}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleBulkDelete();
              }}
              disabled={actionLoading}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {actionLoading
                ? t("inspections.details.dialogs.delete.loading")
                : t("inspections.details.dialogs.delete.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => !open && setCancelTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inspections.details.dialogs.cancel.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inspections.details.dialogs.cancel.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel disabled={actionLoading}>
              {t("inspections.details.dialogs.cancel.keep")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Keep the dialog mounted until the request settles, so a
                // failure can surface instead of the row silently reverting.
                e.preventDefault();
                handleCancelInspection();
              }}
              disabled={actionLoading}
            >
              {actionLoading
                ? t("inspections.details.dialogs.cancel.loading")
                : t("inspections.details.dialogs.cancel.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inspections.details.dialogs.delete.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inspections.details.dialogs.delete.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel disabled={actionLoading}>
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleDeleteInspection();
              }}
              disabled={actionLoading}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {actionLoading
                ? t("inspections.details.dialogs.delete.loading")
                : t("inspections.details.dialogs.delete.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
