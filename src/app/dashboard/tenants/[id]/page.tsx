"use client";

/**
 * Tenant details — a tabbed profile page.
 *
 * Hero header (identity + actions) and a financial stat strip stay fixed
 * while tabs cover the tenant's full record: overview (profile + status),
 * leases (current + history), invoices, payments (tenant-wide ledger), and
 * documents. Tab selection syncs with the URL hash so every panel deep-links.
 */

import { toast } from "sonner";
import { useSession } from "@/lib/auth-client";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { useParams, useRouter } from "next/navigation";
import {
  useState,
  useEffect,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useErrorHandler } from "@/hooks/useErrorHandler";
import {
  ErrorAlert,
  NetworkErrorAlert,
  NotFoundErrorAlert,
} from "@/components/ui/error-alert";
import { DetailPageSkeleton } from "@/components/ui/skeleton-layouts";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  TenantStatusManager,
  TenantStatusDialog,
  TenantDeleteDialog,
  TenantInvoiceHistory,
  TenantLeaseHistory,
  TenantDocuments,
  type TenantStatus,
} from "@/components/tenants";
import { LeaseLedger } from "@/components/leases/LeaseLedger";
import {
  ArrowLeft,
  Edit,
  Trash2,
  User,
  Briefcase,
  Phone,
  Mail,
  Calendar,
  CreditCard,
  FileText,
  FileSignature,
  FolderOpen,
  HandCoins,
  RefreshCw,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { CommunicationHistory } from "@/components/communications/CommunicationHistory";

const TENANT_DETAIL_TABS = [
  "overview",
  "leases",
  "invoices",
  "payments",
  "documents",
  "communications",
] as const;
type TenantDetailTab = (typeof TENANT_DETAIL_TABS)[number];

function isTenantDetailTab(value: string): value is TenantDetailTab {
  return TENANT_DETAIL_TABS.includes(value as TenantDetailTab);
}

interface Tenant {
  _id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  avatar?: string;
  documents?: string[];
  dateOfBirth?: string;
  ssn?: string;
  employmentInfo?: {
    employer: string;
    position: string;
    income: number;
    startDate: string;
  };
  emergencyContacts: Array<{
    name: string;
    relationship: string;
    phone: string;
    email?: string;
  }>;
  creditScore?: number;
  backgroundCheckStatus?: "pending" | "approved" | "rejected";
  // Enhanced status management
  tenantStatus?:
    | "application_submitted"
    | "under_review"
    | "approved"
    | "active"
    | "inactive"
    | "moved_out"
    | "terminated";
  displayStatus?: string;
  statusColor?: string;
  moveInDate?: string;
  moveOutDate?: string;
  applicationDate: string;
  screeningScore?: number;
  applicationNotes?: string;
  lastStatusUpdate?: string;
  hasActiveLease?: boolean;
  activeLeaseCount?: number;
  statusHistory?: Array<{
    status: string;
    changedBy: {
      firstName: string;
      lastName: string;
    };
    changedAt: string;
    reason?: string;
    notes?: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

interface BalanceSummary {
  currentBalance: number;
  totalOutstanding: number;
  overdueAmount: number;
  lastPaymentDate?: string;
  lastPaymentAmount?: number;
}

type HttpError = Error & { status?: number };

export default function TenantDetailPage() {
  const { t, formatDate, formatCurrency } = useLocalizationContext();
  const params = useParams();
  const router = useRouter();
  const { data: session } = useSession();
  const tenantId = params.id as string;

  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [balance, setBalance] = useState<BalanceSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TenantDetailTab>("overview");

  // Status management state
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const deleteBlockedMessage = t("tenants.delete.blockedActiveLease", {
    defaultValue:
      "This tenant has an active lease. Terminate the lease before deleting the tenant.",
  });
  const tenantHasActiveLease =
    tenant?.hasActiveLease || (tenant?.activeLeaseCount ?? 0) > 0;

  // Enhanced error handling
  const { errorState, handleError, clearError, canRetry } = useErrorHandler();

  const fetchTenant = useCallback(async () => {
    try {
      setIsLoading(true);
      clearError(); // Clear any previous errors

      const response = await fetch(`/api/tenants/${tenantId}`);
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const error = new Error(
          errorData.message || `HTTP ${response.status}: Failed to fetch tenant`
        );
        (error as HttpError).status = response.status;
        throw error;
      }

      const data = await response.json();
      const tenantData = data?.data;

      if (!tenantData) {
        throw new Error("Tenant data missing");
      }

      setTenant(tenantData);
    } catch (error) {
      handleError(error);
    } finally {
      setIsLoading(false);
    }
  }, [clearError, handleError, tenantId]);

  // Financial headline numbers for the stat strip. The strip simply stays
  // hidden if the caller lacks financial permissions or the call fails.
  const fetchBalance = useCallback(async () => {
    try {
      const response = await fetch(`/api/tenants/${tenantId}/ledger`, {
        method: "PATCH",
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.success && data.data) {
        setBalance(data.data as BalanceSummary);
      }
    } catch {
      // Non-blocking: the rest of the page works without the summary.
    }
  }, [tenantId]);

  // Status management handlers
  const handleStatusUpdate = (newStatus: TenantStatus) => {
    if (tenant) {
      setTenant({ ...tenant, tenantStatus: newStatus });
    }
    fetchTenant(); // Refresh to get updated data
  };

  const handleDeleteTenant = () => {
    if (tenantHasActiveLease) {
      toast.error(deleteBlockedMessage);
      return;
    }

    setDeleteDialogOpen(true);
  };

  const handleTenantDeleted = () => {
    toast.success(t("tenants.toasts.deleteSuccess"));
    router.push("/dashboard/tenants");
  };

  useEffect(() => {
    fetchTenant();
    fetchBalance();
  }, [fetchTenant, fetchBalance]);

  // Keep each panel directly linkable and make browser back/forward restore
  // the selected tab. Invalid hashes safely fall back to overview.
  useEffect(() => {
    const syncTabFromHash = () => {
      const hash = window.location.hash.slice(1);
      setActiveTab(isTenantDetailTab(hash) ? hash : "overview");
    };
    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);
    return () => window.removeEventListener("hashchange", syncTabFromHash);
  }, []);

  const handleTabChange = (value: string) => {
    if (!isTenantDetailTab(value)) return;
    setActiveTab(value);
    if (window.location.hash !== `#${value}`) {
      window.location.hash = value;
    }
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
      return;
    }
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="tab"]:not(:disabled)',
      ),
    );
    const currentIndex = tabs.indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (currentIndex < 0 || tabs.length === 0) return;

    event.preventDefault();
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowRight"
            ? (currentIndex + 1) % tabs.length
            : (currentIndex - 1 + tabs.length) % tabs.length;
    tabs[nextIndex].focus();
    tabs[nextIndex].click();
  };

  if (isLoading) {
    return <DetailPageSkeleton showImage={false} showTabs={true} />;
  }

  if (errorState.hasError) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Button
            size="sm"
            variant="outline"
            onClick={() => router.push("/dashboard/tenants")}
            className="flex items-center space-x-2"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("tenants.actions.backToList")}</span>
          </Button>
        </div>

        <div className="flex items-center justify-center min-h-[400px]">
          <div className="max-w-md w-full">
            {errorState.errorType === "network" ? (
              <NetworkErrorAlert
                onRetry={canRetry ? fetchTenant : undefined}
                onDismiss={clearError}
              />
            ) : errorState.errorType === "notFound" ? (
              <NotFoundErrorAlert
                resource={t("tenants.resource.singular")}
                onRetry={canRetry ? fetchTenant : undefined}
                onDismiss={clearError}
              />
            ) : (
              <ErrorAlert
                title={t("tenants.error.loadingTenant")}
                message={
                  errorState.error?.message || t("tenants.error.unexpected")
                }
                variant={
                  errorState.errorType === "permission" ? "warning" : "error"
                }
                onRetry={canRetry ? fetchTenant : undefined}
                onDismiss={clearError}
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-2">
            {t("tenants.error.notFound")}
          </h2>
          <p className="text-muted-foreground mb-4">
            {t("tenants.error.notFoundDescription")}
          </p>
          <Link href="/dashboard/tenants">
            <Button>{t("tenants.actions.backToList")}</Button>
          </Link>
        </div>
      </div>
    );
  }

  const fullName = `${tenant.firstName} ${tenant.lastName}`;
  const statusLabel = t(
    `tenants.status.${(tenant.tenantStatus ?? "application_submitted").replace(
      /_([a-z])/g,
      (_, letter: string) => letter.toUpperCase(),
    )}`,
  );
  const hasBalanceOwed = (balance?.currentBalance ?? 0) > 0;
  const hasCredit = (balance?.currentBalance ?? 0) < 0;

  // A slim glance-row that lives inside the hero — the detailed financials
  // are the Payments tab's own ledger stats, so we deliberately keep this
  // light (label + value, no cards) to avoid duplicating that strip.
  const financialMetrics = balance
    ? [
        {
          key: "balance",
          icon: Wallet,
          label: t("tenants.details.stats.balance.title"),
          value: formatCurrency(Math.abs(balance.currentBalance)),
          sub: hasBalanceOwed
            ? t("tenants.details.stats.balance.owed")
            : hasCredit
              ? t("tenants.details.stats.balance.credit")
              : t("tenants.details.stats.balance.settled"),
          valueClass: hasBalanceOwed
            ? "text-warning"
            : hasCredit
              ? "text-success"
              : "",
        },
        {
          key: "overdue",
          icon: TriangleAlert,
          label: t("tenants.details.stats.overdue.title"),
          value: formatCurrency(balance.overdueAmount),
          sub:
            balance.overdueAmount > 0
              ? t("tenants.details.stats.overdue.pastDue")
              : t("tenants.details.stats.overdue.none"),
          valueClass: balance.overdueAmount > 0 ? "text-destructive" : "",
        },
        {
          key: "activeLeases",
          icon: FileSignature,
          label: t("tenants.details.stats.activeLeases.title"),
          value: String(tenant.activeLeaseCount ?? 0),
          sub: tenantHasActiveLease
            ? t("tenants.details.stats.activeLeases.active")
            : t("tenants.details.stats.activeLeases.none"),
          valueClass: "",
        },
        {
          key: "lastPayment",
          icon: HandCoins,
          label: t("tenants.details.stats.lastPayment.title"),
          value: balance.lastPaymentAmount
            ? formatCurrency(balance.lastPaymentAmount)
            : "—",
          sub: balance.lastPaymentDate
            ? formatDate(balance.lastPaymentDate)
            : t("tenants.details.stats.lastPayment.none"),
          valueClass: "",
        },
      ]
    : [];

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Profile hero — identity, actions, and a slim financial glance-row */}
      <Card className="bg-linear-to-r from-primary/5 via-transparent to-transparent">
        <CardContent className="space-y-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center min-w-0">
              <Avatar className="h-20 w-20 ring-2 ring-border shadow-sm shrink-0">
                <AvatarImage src={tenant.avatar || ""} alt={fullName} />
                <AvatarFallback className="text-xl font-semibold bg-primary/10">
                  {tenant.firstName?.[0]}
                  {tenant.lastName?.[0]}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-semibold tracking-tight">
                    {fullName}
                  </h1>
                  <StatusBadge
                    status={tenant.tenantStatus}
                    size="md"
                    label={statusLabel}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Mail className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tenant.email}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    {tenant.phone}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    {t("tenants.details.tenantSince", {
                      values: { date: formatDate(tenant.applicationDate) },
                    })}
                  </span>
                  <span className="font-mono text-xs">
                    {t("tenants.details.tenantId")}: {tenant._id.slice(-8)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => router.push("/dashboard/tenants")}
                className="flex items-center text-muted-foreground"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>{t("tenants.actions.back")}</span>
              </Button>

              <span
                aria-hidden="true"
                className="hidden h-6 w-px bg-border sm:block"
              />

              <Button
                size="sm"
                variant="outline"
                onClick={() => setStatusDialogOpen(true)}
                className="flex items-center"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{t("tenants.actions.changeStatus")}</span>
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  router.push(`/dashboard/tenants/${tenantId}/edit`)
                }
                className="flex items-center"
              >
                <Edit className="h-4 w-4" />
                <span>{t("tenants.actions.editTenant")}</span>
              </Button>

              {tenantHasActiveLease ? (
                <TooltipProvider delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex" tabIndex={0}>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled
                          className="flex items-center text-red-600 border-red-200"
                        >
                          <Trash2 className="h-4 w-4" />
                          <span>{t("tenants.actions.delete")}</span>
                        </Button>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[260px]">
                      <p>{deleteBlockedMessage}</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleDeleteTenant()}
                  className="flex items-center text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 hover:border-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{t("tenants.actions.delete")}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Financial glance-row — hidden on the Payments tab, where the
              ledger renders its own (richer) stat strip and would otherwise
              double up the balance/overdue numbers. */}
          {financialMetrics.length > 0 && activeTab !== "payments" && (
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-5 sm:grid-cols-4">
              {financialMetrics.map((metric) => {
                const Icon = metric.icon;
                return (
                  <div key={metric.key} className="min-w-0 space-y-0.5">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{metric.label}</span>
                    </p>
                    <p
                      className={cn(
                        "text-xl font-bold tracking-tight truncate",
                        metric.valueClass,
                      )}
                    >
                      {metric.value}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {metric.sub}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Main content tabs */}
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="space-y-6"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList
            role="tablist"
            aria-label={t("tenants.details.tabsLabel")}
            onKeyDown={handleTabKeyDown}
            className={cn("grid h-auto w-full min-w-3xl grid-cols-6")}
          >
            <TabsTrigger
              id="tenant-tab-overview"
              role="tab"
              aria-controls="tenant-tabpanel-overview"
              aria-selected={activeTab === "overview"}
              tabIndex={activeTab === "overview" ? 0 : -1}
              value="overview"
              className="flex items-center gap-2"
            >
              <User className="h-4 w-4" />
              {t("tenants.details.tabs.overview")}
            </TabsTrigger>
            <TabsTrigger
              id="tenant-tab-leases"
              role="tab"
              aria-controls="tenant-tabpanel-leases"
              aria-selected={activeTab === "leases"}
              tabIndex={activeTab === "leases" ? 0 : -1}
              value="leases"
              className="flex items-center gap-2"
            >
              <FileSignature className="h-4 w-4" />
              {t("tenants.details.tabs.leases")}
            </TabsTrigger>
            <TabsTrigger
              id="tenant-tab-invoices"
              role="tab"
              aria-controls="tenant-tabpanel-invoices"
              aria-selected={activeTab === "invoices"}
              tabIndex={activeTab === "invoices" ? 0 : -1}
              value="invoices"
              className="flex items-center gap-2"
            >
              <FileText className="h-4 w-4" />
              {t("tenants.details.tabs.invoices")}
            </TabsTrigger>
            <TabsTrigger
              id="tenant-tab-payments"
              role="tab"
              aria-controls="tenant-tabpanel-payments"
              aria-selected={activeTab === "payments"}
              tabIndex={activeTab === "payments" ? 0 : -1}
              value="payments"
              className="flex items-center gap-2"
            >
              <HandCoins className="h-4 w-4" />
              {t("tenants.details.tabs.payments")}
            </TabsTrigger>
            <TabsTrigger
              id="tenant-tab-documents"
              role="tab"
              aria-controls="tenant-tabpanel-documents"
              aria-selected={activeTab === "documents"}
              tabIndex={activeTab === "documents" ? 0 : -1}
              value="documents"
              className="flex items-center gap-2"
            >
              <FolderOpen className="h-4 w-4" />
              {t("tenants.details.tabs.documents")}
            </TabsTrigger>
            <TabsTrigger
              id="tenant-tab-communications"
              role="tab"
              aria-controls="tenant-tabpanel-communications"
              aria-selected={activeTab === "communications"}
              tabIndex={activeTab === "communications" ? 0 : -1}
              value="communications"
              className="flex items-center gap-2"
            >
              <Mail className="h-4 w-4" />
              {t("tenants.details.tabs.communications")}
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Overview */}
        <TabsContent
          id="tenant-tabpanel-overview"
          role="tabpanel"
          aria-labelledby="tenant-tab-overview"
          value="overview"
          className="space-y-6"
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Personal Information */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  {t("tenants.details.personalInfo.title")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("tenants.details.personalInfo.firstName")}
                    </label>
                    <p className="text-sm">{tenant.firstName}</p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("tenants.details.personalInfo.lastName")}
                    </label>
                    <p className="text-sm">{tenant.lastName}</p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("tenants.details.personalInfo.email")}
                    </label>
                    <p className="text-sm flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      {tenant.email}
                    </p>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("tenants.details.personalInfo.phone")}
                    </label>
                    <p className="text-sm flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {tenant.phone}
                    </p>
                  </div>
                  {tenant.dateOfBirth && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.personalInfo.dateOfBirth")}
                      </label>
                      <p className="text-sm flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {formatDate(tenant.dateOfBirth)}
                      </p>
                    </div>
                  )}
                  {tenant.creditScore && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.creditScore")}
                      </label>
                      <p className="text-sm flex items-center gap-1">
                        <CreditCard className="h-3 w-3" />
                        {tenant.creditScore}
                      </p>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Employment Information */}
            {tenant.employmentInfo && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Briefcase className="h-5 w-5" />
                    {t("tenants.details.employmentInfo.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.employmentInfo.employer")}
                      </label>
                      <p className="text-sm">{tenant.employmentInfo.employer}</p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.employmentInfo.position")}
                      </label>
                      <p className="text-sm">{tenant.employmentInfo.position}</p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.employmentInfo.annualIncome")}
                      </label>
                      <p className="text-sm">
                        {formatCurrency(tenant.employmentInfo.income)}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("tenants.details.employmentInfo.startDate")}
                      </label>
                      <p className="text-sm">
                        {formatDate(tenant.employmentInfo.startDate)}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Emergency Contact */}
            {tenant.emergencyContacts.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Phone className="h-5 w-5" />
                    {t("tenants.details.emergencyContact.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {tenant.emergencyContacts.map((contact, index) => (
                    <div key={index} className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">
                          {t("tenants.details.emergencyContact.name")}
                        </label>
                        <p className="text-sm">{contact.name}</p>
                      </div>
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">
                          {t("tenants.details.emergencyContact.relationship")}
                        </label>
                        <p className="text-sm capitalize">
                          {contact.relationship}
                        </p>
                      </div>
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">
                          {t("tenants.details.emergencyContact.phone")}
                        </label>
                        <p className="text-sm">{contact.phone}</p>
                      </div>
                      {contact.email && (
                        <div>
                          <label className="text-sm font-medium text-muted-foreground">
                            {t("tenants.details.emergencyContact.email")}
                          </label>
                          <p className="text-sm">{contact.email}</p>
                        </div>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Move Dates */}
            {(tenant.moveInDate || tenant.moveOutDate) && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Calendar className="h-5 w-5" />
                    {t("tenants.details.moveDates.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-4">
                    {tenant.moveInDate && (
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">
                          {t("tenants.details.moveDates.moveInDate")}
                        </label>
                        <p className="text-sm">{formatDate(tenant.moveInDate)}</p>
                      </div>
                    )}
                    {tenant.moveOutDate && (
                      <div>
                        <label className="text-sm font-medium text-muted-foreground">
                          {t("tenants.details.moveDates.moveOutDate")}
                        </label>
                        <p className="text-sm">
                          {formatDate(tenant.moveOutDate)}
                        </p>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Tenant Status Management */}
            <TenantStatusManager
              tenant={tenant}
              onStatusChange={() => {
                // Refresh tenant data after status change
                fetchTenant();
              }}
              userRole={session?.user?.role || "manager"}
            />
          </div>
        </TabsContent>

        {/* Leases */}
        <TabsContent
          id="tenant-tabpanel-leases"
          role="tabpanel"
          aria-labelledby="tenant-tab-leases"
          value="leases"
          className="space-y-6"
        >
          <TenantLeaseHistory tenantId={tenant._id} />
        </TabsContent>

        {/* Invoices */}
        <TabsContent
          id="tenant-tabpanel-invoices"
          role="tabpanel"
          aria-labelledby="tenant-tab-invoices"
          value="invoices"
          className="space-y-6"
        >
          <TenantInvoiceHistory tenantId={tenant._id} />
        </TabsContent>

        {/* Payments */}
        <TabsContent
          id="tenant-tabpanel-payments"
          role="tabpanel"
          aria-labelledby="tenant-tab-payments"
          value="payments"
          className="space-y-6"
        >
          <LeaseLedger tenantId={tenant._id} onChanged={fetchBalance} />
        </TabsContent>

        {/* Documents */}
        <TabsContent
          id="tenant-tabpanel-documents"
          role="tabpanel"
          aria-labelledby="tenant-tab-documents"
          value="documents"
          className="space-y-6"
        >
          <TenantDocuments
            tenantId={tenant._id}
            documents={tenant.documents ?? []}
            onUpdate={fetchTenant}
          />
        </TabsContent>

        {/* Communications */}
        <TabsContent
          id="tenant-tabpanel-communications"
          role="tabpanel"
          aria-labelledby="tenant-tab-communications"
          value="communications"
          className="space-y-6"
        >
          {/* This screen's tenant `_id` is the user account id (see
              tenantIdentityDAL.getTenantView), which is exactly what the
              communication log stores as the recipient. */}
          <CommunicationHistory
            tenantId={tenant._id}
            title="Email history"
            description="Every email this tenant has been sent — reminders, overdue notices, lease notices and invoices."
          />
        </TabsContent>
      </Tabs>

      {/* Status Management Dialog */}
      {tenant && (
        <TenantStatusDialog
          isOpen={statusDialogOpen}
          onClose={() => setStatusDialogOpen(false)}
          tenant={{
            _id: tenant._id,
            firstName: tenant.firstName,
            lastName: tenant.lastName,
            tenantStatus: tenant.tenantStatus,
            lastStatusUpdate: tenant.lastStatusUpdate,
          }}
          hasActiveLease={Boolean(tenantHasActiveLease)}
          onStatusChange={handleStatusUpdate}
          userRole={session?.user?.role || ""}
        />
      )}

      {/* Delete Confirmation Dialog */}
      {tenant && (
        <TenantDeleteDialog
          isOpen={deleteDialogOpen}
          onClose={() => setDeleteDialogOpen(false)}
          tenant={{
            _id: tenant._id,
            firstName: tenant.firstName,
            lastName: tenant.lastName,
            tenantStatus: tenant.tenantStatus,
            hasActiveLease: tenant.hasActiveLease,
            activeLeaseCount: tenant.activeLeaseCount,
          }}
          onDelete={handleTenantDeleted}
          userRole={session?.user?.role || ""}
        />
      )}
    </div>
  );
}
