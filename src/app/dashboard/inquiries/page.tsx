"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  Inbox,
  Loader2,
  Mail,
  MailQuestionMark,
  MoreHorizontal,
  Phone,
  RotateCcw,
  Search as SearchIcon,
  Trash2,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useDebounce } from "@/hooks/useDebounce";
import { useAuthorization } from "@/hooks/useAuthorization";
import { refreshInquiryCounts } from "@/lib/sidebar-utils";
import { InquiryStatus, InquiryTopic } from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { GlobalPagination } from "@/components/ui/global-pagination";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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

import type { InquiryListItem, InquiryStats } from "./types";

const DEFAULT_STATS: InquiryStats = {
  total: 0,
  new: 0,
  inProgress: 0,
  replied: 0,
  closed: 0,
  spam: 0,
};

function truncateWords(text: string, maxWords: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  const words = normalized.split(" ");
  if (words.length <= maxWords) return normalized;
  return `${words.slice(0, maxWords).join(" ")}...`;
}

function InquiriesPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isAdmin } = useAuthorization();
  const { t, formatDate } = useLocalizationContext();

  // ---------- URL-backed state ----------

  const currentStatus = searchParams.get("status") || "all";
  const currentTopic = searchParams.get("topic") || "all";
  const currentSearch = searchParams.get("q") || "";
  const currentPage = Math.max(
    Number.parseInt(searchParams.get("page") || "1", 10) || 1,
    1,
  );
  const currentLimit = Math.min(
    Number.parseInt(searchParams.get("limit") || "20", 10) || 20,
    100,
  );

  const [searchInput, setSearchInput] = useState(currentSearch);
  const searchSyncTargetRef = useRef<string | null>(currentSearch);
  const debouncedSearch = useDebounce(searchInput, 300);

  useEffect(() => {
    searchSyncTargetRef.current = currentSearch;
    setSearchInput(currentSearch);
  }, [currentSearch]);

  // ---------- Data state ----------

  const [inquiries, setInquiries] = useState<InquiryListItem[]>([]);
  const [stats, setStats] = useState<InquiryStats>(DEFAULT_STATS);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const [deleteTarget, setDeleteTarget] = useState<InquiryListItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // ---------- URL param helper ----------

  const pendingUpdatesRef = useRef<Record<string, string | null>>({});
  const flushTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      Object.assign(pendingUpdatesRef.current, updates);
      if (flushTimeoutRef.current) clearTimeout(flushTimeoutRef.current);

      flushTimeoutRef.current = setTimeout(() => {
        const params = new URLSearchParams(searchParams.toString());
        Object.entries(pendingUpdatesRef.current).forEach(([key, value]) => {
          if (!value) params.delete(key);
          else params.set(key, value);
        });
        pendingUpdatesRef.current = {};
        flushTimeoutRef.current = null;
        const nextQuery = params.toString();
        router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
          scroll: false,
        });
      }, 0);
    },
    [pathname, router, searchParams],
  );

  useEffect(() => {
    return () => {
      if (flushTimeoutRef.current) clearTimeout(flushTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    const syncTarget = searchSyncTargetRef.current;
    if (syncTarget !== null) {
      if (searchInput === syncTarget && debouncedSearch === syncTarget) {
        searchSyncTargetRef.current = null;
      }
      return;
    }

    if (debouncedSearch !== searchInput) return;
    if (debouncedSearch.trim() === currentSearch) return;

    updateParams({ q: debouncedSearch.trim() || null, page: "1" });
  }, [currentSearch, debouncedSearch, searchInput, updateParams]);

  // ---------- Fetch ----------

  const fetchInquiries = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      params.set("page", String(currentPage));
      params.set("limit", String(currentLimit));
      if (currentStatus !== "all") params.set("status", currentStatus);
      if (currentTopic !== "all") params.set("topic", currentTopic);
      if (debouncedSearch) params.set("search", debouncedSearch);

      const response = await fetch(`/api/inquiries?${params.toString()}`);
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || t("inquiries.error.fetch"));
      }

      setInquiries(payload.data?.inquiries ?? []);
      setStats(payload.data?.stats ?? DEFAULT_STATS);
      setPagination({
        page: payload.pagination?.page ?? currentPage,
        limit: payload.pagination?.limit ?? currentLimit,
        total: payload.pagination?.total ?? 0,
        totalPages: payload.pagination?.totalPages ?? 1,
      });
    } catch (fetchError) {
      setError(
        fetchError instanceof Error
          ? fetchError.message
          : t("inquiries.error.fetch"),
      );
      setInquiries([]);
    } finally {
      setIsLoading(false);
    }
  }, [
    currentLimit,
    currentPage,
    currentStatus,
    currentTopic,
    debouncedSearch,
    t,
  ]);

  useEffect(() => {
    void fetchInquiries();
  }, [fetchInquiries]);

  // ---------- Mutations ----------

  const changeStatus = useCallback(
    async (inquiry: InquiryListItem, status: InquiryStatus) => {
      try {
        const response = await fetch(`/api/inquiries/${inquiry.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload?.success) {
          throw new Error(payload?.error || t("inquiries.error.update"));
        }

        toast.success(t("inquiries.toast.updated"));
        refreshInquiryCounts();
        void fetchInquiries();
      } catch (updateError) {
        toast.error(
          updateError instanceof Error
            ? updateError.message
            : t("inquiries.error.update"),
        );
      }
    },
    [fetchInquiries, t],
  );

  const handleDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);

    try {
      const response = await fetch(`/api/inquiries/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || t("inquiries.error.delete"));
      }

      toast.success(t("inquiries.toast.deleted"));
      setDeleteTarget(null);
      refreshInquiryCounts();
      void fetchInquiries();
    } catch (deleteError) {
      toast.error(
        deleteError instanceof Error
          ? deleteError.message
          : t("inquiries.error.delete"),
      );
    } finally {
      setIsDeleting(false);
    }
  }, [deleteTarget, fetchInquiries, t]);

  // ---------- Options ----------

  const statusOptions = useMemo(
    () => [
      { value: "all", label: t("inquiries.filter.status.all") },
      ...Object.values(InquiryStatus).map((status) => ({
        value: status,
        label: t(`inquiries.status.${status}`),
      })),
    ],
    [t],
  );

  const topicOptions = useMemo(
    () => [
      { value: "all", label: t("inquiries.filter.topic.all") },
      ...Object.values(InquiryTopic).map((topic) => ({
        value: topic,
        label: t(`inquiries.topic.${topic}`),
      })),
    ],
    [t],
  );

  // ---------- Table ----------

  const columns = useMemo<DataTableColumn<InquiryListItem>[]>(
    () => [
      {
        id: "sender",
        header: t("inquiries.table.sender"),
        cell: (item) => (
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2">
              {/* An untouched inquiry is the only thing in this table that
                  needs chasing, so it gets the only visual marker. */}
              {item.status === InquiryStatus.NEW && (
                <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
              )}
              <p className="truncate text-sm font-medium text-foreground">
                {item.firstName} {item.lastName}
              </p>
            </div>
            <p className="flex items-center gap-1 truncate text-sm text-muted-foreground">
              <Mail className="h-3 w-3 shrink-0" />
              {item.email}
            </p>
            {item.phone && (
              <p className="flex items-center gap-1 truncate text-sm text-muted-foreground">
                <Phone className="h-3 w-3 shrink-0" />
                {item.phone}
              </p>
            )}
          </div>
        ),
        className: "min-w-[220px]",
      },
      {
        id: "message",
        header: t("inquiries.table.message"),
        cell: (item) => (
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium text-foreground">
              {t(`inquiries.topic.${item.topic}`)}
            </p>
            <p className="line-clamp-1 text-sm text-muted-foreground">
              <span title={item.message}>{truncateWords(item.message, 10)}</span>
            </p>
            {item.propertyLabel && (
              <p className="truncate text-sm text-muted-foreground">
                {item.propertyLabel}
              </p>
            )}
          </div>
        ),
        className: "min-w-[280px]",
      },
      {
        id: "status",
        header: t("inquiries.table.status"),
        cell: (item) => (
          <div className="space-y-1">
            <StatusBadge
              status={item.status}
              label={t(`inquiries.status.${item.status}`)}
            />
            {item.replies?.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {t("inquiries.table.replyCount", {
                  values: { count: item.replies.length },
                })}
              </p>
            )}
          </div>
        ),
        width: "w-[150px]",
      },
      {
        id: "received",
        header: t("inquiries.table.received"),
        cell: (item) => (
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">
              {formatDistanceToNow(new Date(item.createdAt), {
                addSuffix: true,
              })}
            </p>
            <p className="text-sm text-muted-foreground">
              {formatDate(new Date(item.createdAt), {
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              })}
            </p>
          </div>
        ),
        width: "w-[160px]",
        visibility: "md",
      },
      {
        id: "actions",
        header: t("inquiries.table.actions"),
        cell: (item) => (
          <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t("inquiries.table.actions")}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => router.push(`/dashboard/inquiries/${item.id}`)}
                >
                  <Eye className="mr-2 h-4 w-4" />
                  {t("inquiries.actions.view")}
                </DropdownMenuItem>
                {item.status !== InquiryStatus.CLOSED && (
                  <DropdownMenuItem
                    onClick={() => void changeStatus(item, InquiryStatus.CLOSED)}
                  >
                    <CheckCircle2 className="mr-2 h-4 w-4" />
                    {t("inquiries.actions.close")}
                  </DropdownMenuItem>
                )}
                {item.status !== InquiryStatus.SPAM && (
                  <DropdownMenuItem
                    onClick={() => void changeStatus(item, InquiryStatus.SPAM)}
                  >
                    <Ban className="mr-2 h-4 w-4" />
                    {t("inquiries.actions.markSpam")}
                  </DropdownMenuItem>
                )}
                {isAdmin && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => setDeleteTarget(item)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {t("inquiries.actions.delete")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
        width: "w-[80px]",
        align: "right",
      },
    ],
    [changeStatus, formatDate, isAdmin, router, t],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("inquiries.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("inquiries.header.subtitle")}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void fetchInquiries()}
          disabled={isLoading}
        >
          <RotateCcw className="h-4 w-4" />
          {t("inquiries.actions.refresh")}
        </Button>
      </div>

      <AnalyticsCardGrid className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <AnalyticsCard
          title={t("inquiries.stats.total.title")}
          value={stats.total}
          description={t("inquiries.stats.total.description")}
          icon={Inbox}
          iconColor="primary"
        />
        <AnalyticsCard
          title={t("inquiries.stats.new.title")}
          value={stats.new}
          description={t("inquiries.stats.new.description")}
          icon={MailQuestionMark}
          iconColor="warning"
        />
        <AnalyticsCard
          title={t("inquiries.stats.replied.title")}
          value={stats.replied}
          description={t("inquiries.stats.replied.description")}
          icon={CheckCircle2}
          iconColor="success"
        />
        <AnalyticsCard
          title={t("inquiries.stats.closed.title")}
          value={stats.closed}
          description={t("inquiries.stats.closed.description")}
          icon={Ban}
          iconColor="info"
        />
      </AnalyticsCardGrid>

      <Card className="gap-2">
        <CardHeader>
          <div className="flex flex-col gap-3 rounded-lg bg-gray-50/50 p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:bg-gray-800/50 dark:shadow-none lg:flex-row lg:items-center">
            <div className="relative min-w-0 lg:min-w-48 lg:flex-1">
              <SearchIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
              <Input
                value={searchInput}
                onChange={(event) => {
                  searchSyncTargetRef.current = null;
                  setSearchInput(event.target.value);
                }}
                placeholder={t("inquiries.search.placeholder")}
                className="h-10 border-gray-200 bg-white pl-10 focus:border-blue-400 focus:ring-1 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800 dark:focus:border-blue-500 dark:focus:ring-blue-500"
              />
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-nowrap lg:justify-end">
              <Select
                value={currentStatus}
                onValueChange={(value) =>
                  updateParams({
                    status: value === "all" ? null : value,
                    page: "1",
                  })
                }
              >
                <SelectTrigger className="h-10 w-full border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800 sm:w-44">
                  <SelectValue placeholder={t("inquiries.filter.status.all")} />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={currentTopic}
                onValueChange={(value) =>
                  updateParams({
                    topic: value === "all" ? null : value,
                    page: "1",
                  })
                }
              >
                <SelectTrigger className="h-10 w-full border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800 sm:w-48">
                  <SelectValue placeholder={t("inquiries.filter.topic.all")} />
                </SelectTrigger>
                <SelectContent>
                  {topicOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <DataTable
            columns={columns}
            data={inquiries}
            loading={isLoading}
            getRowKey={(item) => item.id}
            onRowClick={(item) => router.push(`/dashboard/inquiries/${item.id}`)}
            getRowClassName={(item) =>
              cn(
                "cursor-pointer",
                item.status === InquiryStatus.NEW && "bg-primary/5",
              )
            }
            error={
              error
                ? {
                    message: error,
                    icon: <AlertTriangle className="h-10 w-10 text-destructive" />,
                    onRetry: () => void fetchInquiries(),
                    retryLabel: t("inquiries.actions.retry"),
                  }
                : null
            }
            emptyState={{
              icon: (
                <MailQuestionMark className="h-10 w-10 text-muted-foreground" />
              ),
              title: t("inquiries.empty.title"),
              description: t("inquiries.empty.description"),
            }}
            loadingConfig={{ rows: pagination.limit || 8 }}
            responsiveMode="container"
            stickyActionColumn
          />

          {inquiries.length > 0 && (
            <GlobalPagination
              currentPage={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.total}
              pageSize={pagination.limit}
              onPageChange={(page) => updateParams({ page: String(page) })}
              onPageSizeChange={(pageSize) =>
                updateParams({ limit: String(pageSize), page: "1" })
              }
              disabled={isLoading}
            />
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("inquiries.delete.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("inquiries.delete.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>
              {t("inquiries.actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
              disabled={isDeleting}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("inquiries.actions.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function InquiriesPage() {
  return (
    <Suspense fallback={null}>
      <InquiriesPageContent />
    </Suspense>
  );
}
