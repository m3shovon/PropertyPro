"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LeaseStatus } from "@/types";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ArrowLeft,
  MoreHorizontal,
  Edit,
  Calendar,
  DollarSign,
  Home,
  User,
  FileText,
  CheckCircle,
  MapPin,
  Phone,
  Mail,
  Settings,
  Building,
  Trash2,
} from "lucide-react";
import {
  useState,
  useEffect,
  use,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { LeaseActions } from "@/components/leases/LeaseActions";
import {
  LeaseStatusChanger,
  LeaseCapabilities,
} from "@/components/leases/LeaseStatusChanger";
import { LeaseDocuments } from "@/components/leases/LeaseDocuments";
import { leaseService, LeaseResponse } from "@/lib/services/lease.service";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";
import { DeleteConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  canDeleteLease,
  canEditLease,
} from "@/components/leases/LeaseStatusBadge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { LeaseLedger } from "@/components/leases/LeaseLedger";
import { LeaseDepositCard } from "@/components/leases/LeaseDepositCard";
import { useAuthorization } from "@/hooks/useAuthorization";
import { cn } from "@/lib/utils";

const LEASE_DETAIL_TABS = [
  "overview",
  "payments",
  "documents",
  "settings",
] as const;
type LeaseDetailTab = (typeof LEASE_DETAIL_TABS)[number];

function isLeaseDetailTab(value: string): value is LeaseDetailTab {
  return LEASE_DETAIL_TABS.includes(value as LeaseDetailTab);
}

interface LeaseDetailsPageProps {
  params: Promise<{
    id: string;
  }>;
}

export default function LeaseDetailsPage({ params }: LeaseDetailsPageProps) {
  const router = useRouter();
  const { isTenant, can } = useAuthorization();
  const canDelete = can("lease_delete");
  const { t, formatCurrency, formatDate, formatNumber } =
    useLocalizationContext();

  const resolvedParams = use(params);
  const [lease, setLease] = useState<LeaseResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDeleting, setIsDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<LeaseDetailTab>("overview");

  // Deep links such as /dashboard/leases/<id>?action=renew, used by the
  // expiring-leases menu, should land on the action they name. Read once on
  // mount so a later re-render does not reopen a dialog the user closed.
  const searchParams = useSearchParams();
  const rawAction = searchParams.get("action");
  const requestedAction =
    rawAction === "renew" || rawAction === "sign" ? rawAction : null;

  const fetchLease = useCallback(async () => {
    try {
      setLoading(true);
      const leaseData = await leaseService.getLeaseById(resolvedParams.id);
      setLease(leaseData);
    } catch (error) {
      showSimpleError(
        t("leases.details.toasts.loadErrorTitle"),
        t("leases.details.toasts.fetchError"),
      );
      router.push("/dashboard/leases");
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id, router, t]);

  useEffect(() => {
    fetchLease();
  }, [fetchLease]);

  // Keep each focused panel directly linkable and make browser back/forward
  // restore the selected tab. Invalid or tenant-only hashes safely fall back.
  useEffect(() => {
    const syncTabFromHash = () => {
      const hash = window.location.hash.slice(1);
      const nextTab = isLeaseDetailTab(hash) ? hash : "overview";
      setActiveTab(isTenant && nextTab === "settings" ? "overview" : nextTab);
    };
    syncTabFromHash();
    window.addEventListener("hashchange", syncTabFromHash);
    return () => window.removeEventListener("hashchange", syncTabFromHash);
  }, [isTenant]);

  const handleTabChange = (value: string) => {
    if (!isLeaseDetailTab(value) || (isTenant && value === "settings")) return;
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
    const currentIndex = tabs.indexOf(document.activeElement as HTMLButtonElement);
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

  const handleDelete = async () => {
    try {
      setIsDeleting(true);
      const cascade = await leaseService.deleteLease(resolvedParams.id);
      const swept =
        (cascade?.invoices ?? 0) +
        (cascade?.payments ?? 0) +
        (cascade?.deposits ?? 0) +
        (cascade?.documents ?? 0);
      showSimpleSuccess(
        t("leases.actions.delete"),
        swept > 0
          ? t("leases.toasts.deleteSuccessWithRecords", {
              values: { count: swept },
            })
          : t("leases.toasts.deleteSuccess")
      );
      router.push("/dashboard/leases");
    } catch (error) {
      showSimpleError(
        t("leases.details.toasts.loadErrorTitle"),
        error instanceof Error ? error.message : t("leases.toasts.deleteError")
      );
    } finally {
      setIsDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-8 animate-fade-in-up">
        <div className="flex items-center gap-6">
          <Skeleton className="h-12 w-24 rounded-xl" />
          <div className="space-y-3">
            <Skeleton className="h-10 w-80 rounded-lg" />
            <Skeleton className="h-5 w-64 rounded-md" />
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-8">
            <Skeleton className="h-80 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
          <div className="space-y-8">
            <Skeleton className="h-48 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        </div>
      </div>
    );
  }

  if (!lease) {
    return (
      <div className="flex items-center justify-center min-h-[500px] animate-fade-in-up">
        <div className="text-center p-8 rounded-xl bg-card shadow-sm">
          <div className="p-4 rounded-full bg-muted/50 w-fit mx-auto mb-6">
            <FileText className="h-16 w-16 text-muted-foreground" />
          </div>
          <h3 className="text-2xl font-bold mb-3">
            {t("leases.details.notFound.title")}
          </h3>
          <p className="text-muted-foreground mb-8 text-lg leading-relaxed max-w-md">
            {t("leases.details.notFound.description")}
          </p>
          <Button onClick={() => router.push("/dashboard/leases")} size="lg">
            {t("leases.details.notFound.backButton")}
          </Button>
        </div>
      </div>
    );
  }

  const daysRemaining = leaseService.getDaysRemaining(lease.endDate);

  return (
    <div className="space-y-8 animate-fade-in-up">
      {/* Header — back at top-left, status beside the title, and lifecycle
          actions kept separate from the page's informational navigation. */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-2 lg:gap-3 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => router.push("/dashboard/leases")}
            aria-label={t("leases.details.actions.back")}
            className="mt-0.5 shrink-0 cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="space-y-1.5 min-w-0">
            <p className="font-mono text-xs font-semibold text-primary">
              {t("leases.labels.leaseNumber")}: {lease.leaseNumber}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight">
                {lease.propertyId?.name ||
                  t("leases.labels.propertyNotAvailable")}
                {lease.unit
                  ? ` · ${t("leases.labels.unit")} ${lease.unit.unitNumber}`
                  : ""}
              </h1>
              <StatusBadge
                status={lease.status}
                size="md"
                label={t(`leases.status.${lease.status}`)}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              {lease.tenantId?.firstName && lease.tenantId?.lastName
                ? `${lease.tenantId.firstName} ${lease.tenantId.lastName}`
                : t("leases.labels.unknownTenant")}
              {" • "}
              {formatDate(lease.startDate)} – {formatDate(lease.endDate)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 lg:gap-3 shrink-0">
          <LeaseActions
            lease={lease}
            onUpdate={fetchLease}
            isTenant={isTenant}
            autoOpenAction={requestedAction}
          />
          {!isTenant &&
            (canEditLease(lease.status) ||
              (canDelete && canDeleteLease(lease.status))) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild className="cursor-pointer">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t("leases.details.dropdown.actionsLabel")}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>
                    {t("leases.details.dropdown.actionsLabel")}
                  </DropdownMenuLabel>
                  {canEditLease(lease.status) && (
                    <DropdownMenuItem asChild>
                      <Link href={`/dashboard/leases/${lease._id}/edit`}>
                        <Edit className="mr-2 h-4 w-4" />
                        {t("leases.details.actions.editLease")}
                      </Link>
                    </DropdownMenuItem>
                  )}
                  {canDelete && canDeleteLease(lease.status) && (
                    <DeleteConfirmationDialog
                      itemName={
                        lease.propertyId?.name ||
                        t("leases.labels.propertyNotAvailable")
                      }
                      itemType="lease"
                      extraWarning={
                        lease.status === LeaseStatus.DRAFT
                          ? undefined
                          : t("leases.dialog.delete.endedLeaseWarning")
                      }
                      onConfirm={handleDelete}
                      loading={isDeleting}
                    >
                      <DropdownMenuItem
                        onSelect={(event) => event.preventDefault()}
                        className="text-destructive focus:text-destructive"
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t("leases.actions.delete")}
                      </DropdownMenuItem>
                    </DeleteConfirmationDialog>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
        </div>
      </div>

      {/* Main Content with Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        className="space-y-6"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList
            role="tablist"
            aria-label={t("leases.details.header.subtitle")}
            onKeyDown={handleTabKeyDown}
            className={cn(
              "grid h-auto w-full min-w-[32rem]",
              isTenant ? "grid-cols-3" : "grid-cols-4",
            )}
          >
            <TabsTrigger
              id="lease-tab-overview"
              role="tab"
              aria-controls="lease-tabpanel-overview"
              aria-selected={activeTab === "overview"}
              tabIndex={activeTab === "overview" ? 0 : -1}
              value="overview"
              className="flex items-center gap-2"
            >
              <Home className="h-4 w-4" />
              {t("leases.details.tabs.overview")}
            </TabsTrigger>
            <TabsTrigger
              id="lease-tab-payments"
              role="tab"
              aria-controls="lease-tabpanel-payments"
              aria-selected={activeTab === "payments"}
              tabIndex={activeTab === "payments" ? 0 : -1}
              value="payments"
              className="flex items-center gap-2"
            >
              <DollarSign className="h-4 w-4" />
              {t("leases.details.tabs.payments")}
            </TabsTrigger>
            <TabsTrigger
              id="lease-tab-documents"
              role="tab"
              aria-controls="lease-tabpanel-documents"
              aria-selected={activeTab === "documents"}
              tabIndex={activeTab === "documents" ? 0 : -1}
              value="documents"
              className="flex items-center gap-2"
            >
              <FileText className="h-4 w-4" />
              {t("leases.details.tabs.documents")}
            </TabsTrigger>
            {!isTenant && (
              <TabsTrigger
                id="lease-tab-settings"
                role="tab"
                aria-controls="lease-tabpanel-settings"
                aria-selected={activeTab === "settings"}
                tabIndex={activeTab === "settings" ? 0 : -1}
                value="settings"
                className="flex items-center gap-2"
              >
                <Settings className="h-4 w-4" />
                {t("leases.details.tabs.settings")}
              </TabsTrigger>
            )}
          </TabsList>
        </div>

        <TabsContent
          id="lease-tabpanel-overview"
          role="tabpanel"
          aria-labelledby="lease-tab-overview"
          value="overview"
          className="space-y-6"
        >
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 lg:gap-8">
            {/* Main Content */}
            <div className="xl:col-span-2 space-y-6 lg:space-y-8">
              {/* Property Information */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Home className="h-5 w-5" />
                    {t("leases.details.property.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 lg:space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.nameLabel")}
                      </label>
                      <p className="text-lg font-semibold break-words">
                        {lease.propertyId?.name ||
                          t("leases.labels.propertyNotAvailable")}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.typeLabel")}
                      </label>
                      <p className="font-medium capitalize">
                        {lease.propertyId?.type ||
                          t("leases.details.property.typeNotAvailable")}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("leases.details.property.addressLabel")}
                    </label>
                    <div className="flex items-center gap-2 mt-1">
                      <MapPin className="h-4 w-4 text-muted-foreground shrink-0" />
                      <p className="font-medium break-words">
                        {lease.propertyId?.address ? (
                          <>
                            {lease.propertyId.address.street},{" "}
                            {lease.propertyId.address.city},{" "}
                            {lease.propertyId.address.state}{" "}
                            {lease.propertyId.address.zipCode}
                          </>
                        ) : (
                          t("leases.labels.addressNotAvailable")
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Unit Information - prioritize unit details over property details */}
                  {lease.unit && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.unitDetailsTitle")}
                      </label>
                      <div className="flex items-center gap-2 mt-1">
                        <Building className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="font-medium">
                          {t("leases.labels.unit")} {lease.unit.unitNumber}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.bedrooms")}
                      </label>
                      <p className="text-lg font-semibold">
                        {lease.unit?.bedrooms ||
                          lease.propertyId?.bedrooms ||
                          t("leases.details.common.notAvailable")}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.bathrooms")}
                      </label>
                      <p className="text-lg font-semibold">
                        {lease.unit?.bathrooms ||
                          lease.propertyId?.bathrooms ||
                          t("leases.details.common.notAvailable")}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.property.squareFeet")}
                      </label>
                      <p className="text-lg font-semibold">
                        {(() => {
                          const squareFootage =
                            lease.unit?.squareFootage ||
                            lease.propertyId?.squareFootage;
                          return squareFootage
                            ? formatNumber(squareFootage)
                            : t("leases.details.common.notAvailable");
                        })()}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Tenant Information */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <User className="h-5 w-5" />
                    {t("leases.details.tenant.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.tenant.fullName")}
                      </label>
                      <p className="text-lg font-semibold">
                        {lease.tenantId?.firstName && lease.tenantId?.lastName
                          ? `${lease.tenantId.firstName} ${lease.tenantId.lastName}`
                          : t("leases.labels.unknownTenant")}
                      </p>
                    </div>
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.tenant.email")}
                      </label>
                      <div className="flex items-center gap-2 mt-1">
                        <Mail className="h-4 w-4 text-muted-foreground" />
                        <p>
                          {lease.tenantId?.email || t("leases.labels.noEmail")}
                        </p>
                      </div>
                    </div>
                  </div>

                  {lease.tenantId?.phone && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.tenant.phone")}
                      </label>
                      <div className="flex items-center gap-2 mt-1">
                        <Phone className="h-4 w-4 text-muted-foreground" />
                        <p>{lease.tenantId.phone}</p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Lease Terms */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Settings className="h-5 w-5" />
                    {t("leases.details.terms.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                  {/* Utilities */}
                  {lease.terms.utilities.length > 0 && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground mb-2 block">
                        {t("leases.details.terms.utilitiesIncluded")}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {lease.terms.utilities.map((utility) => (
                          <Badge
                            key={utility}
                            variant="secondary"
                            className="capitalize"
                          >
                            {utility}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Restrictions */}
                  {lease.terms.restrictions.length > 0 && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground mb-2 block">
                        {t("leases.details.terms.restrictions")}
                      </label>
                      <div className="space-y-2">
                        {lease.terms.restrictions.map((restriction, index) => (
                          <div
                            key={index}
                            className="flex items-center gap-2 text-sm"
                          >
                            <div className="w-1.5 h-1.5 bg-muted-foreground rounded-full"></div>
                            <span>{restriction}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Renewal Options */}
                  {lease.renewalOptions?.available && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground mb-2 block">
                        {t("leases.details.terms.renewalOptions")}
                      </label>
                      <div className="p-3 rounded-md shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
                        <div className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-success shrink-0" />
                          <span className="text-sm font-medium">
                            {t("leases.details.terms.renewalAvailable")}
                          </span>
                        </div>
                        {lease.renewalOptions.terms && (
                          <p className="text-sm text-muted-foreground mt-2">
                            {lease.renewalOptions.terms}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Notes */}
                  {lease.notes && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground mb-2 block">
                        {t("leases.details.terms.additionalNotes")}
                      </label>
                      <div className="p-3 bg-muted/50 rounded-md">
                        <p className="text-sm">{lease.notes}</p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Sidebar */}
            <div className="space-y-6 lg:space-y-8">
              {/* Lease Summary */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Calendar className="h-5 w-5" />
                    {t("leases.details.summary.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("leases.details.summary.leasePeriod")}
                    </label>
                    <p className="font-semibold">
                      {formatDate(lease.startDate)} -{" "}
                      {formatDate(lease.endDate)}
                    </p>
                  </div>

                  <div>
                    <label className="text-sm font-medium text-muted-foreground">
                      {t("leases.details.summary.duration")}
                    </label>
                    <p>
                      {leaseService.formatLeaseDuration(
                        lease.startDate,
                        lease.endDate
                      )}
                    </p>
                  </div>

                  {lease.status === LeaseStatus.ACTIVE && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.summary.daysRemaining")}
                      </label>
                      <p
                        className={`font-semibold ${
                          daysRemaining < 30
                            ? "text-red-600"
                            : daysRemaining < 60
                            ? "text-orange-600"
                            : "text-green-600"
                        }`}
                      >
                        {daysRemaining > 0
                          ? t("leases.labels.days", {
                              values: { days: daysRemaining },
                            })
                          : t("leases.labels.expired")}
                      </p>
                    </div>
                  )}

                  {lease.signedDate && (
                    <div>
                      <label className="text-sm font-medium text-muted-foreground">
                        {t("leases.details.summary.signedDate")}
                      </label>
                      <div className="flex items-center gap-2 mt-1">
                        <CheckCircle className="h-4 w-4 text-green-600" />
                        <p>{formatDate(lease.signedDate)}</p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Financial Terms */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <DollarSign className="h-5 w-5" />
                    {t("leases.details.financial.title")}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="divide-y divide-border/60">
                    <div className="flex justify-between items-center gap-2 py-2.5 first:pt-0">
                      <span className="text-sm text-muted-foreground">
                        {t("leases.details.financial.monthlyRent")}
                      </span>
                      <span className="font-semibold">
                        {formatCurrency(lease.terms.rentAmount)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2 py-2.5">
                      <span className="text-sm text-muted-foreground">
                        {t("leases.details.financial.securityDeposit")}
                      </span>
                      <span className="font-semibold">
                        {formatCurrency(lease.terms.securityDeposit)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center gap-2 py-2.5 last:pb-0">
                      <span className="text-sm text-muted-foreground">
                        {t("leases.details.financial.lateFee")}
                      </span>
                      <span className="font-semibold">
                        {formatCurrency(lease.terms.lateFee)}
                      </span>
                    </div>
                    {lease.terms.petDeposit && lease.terms.petDeposit > 0 && (
                      <div className="flex justify-between items-center gap-2 py-2.5 last:pb-0">
                        <span className="text-sm text-muted-foreground">
                          {t("leases.details.financial.petDeposit")}
                        </span>
                        <span className="font-semibold">
                          {formatCurrency(lease.terms.petDeposit)}
                        </span>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Security Deposit */}
              {!isTenant && (
                <LeaseDepositCard
                  leaseId={lease._id}
                  fallbackAmount={lease.terms.securityDeposit}
                />
              )}

            </div>
          </div>
        </TabsContent>

        <TabsContent
          id="lease-tabpanel-payments"
          role="tabpanel"
          aria-labelledby="lease-tab-payments"
          value="payments"
          className="space-y-6"
        >
          <LeaseLedger leaseId={lease._id} onChanged={fetchLease} />
        </TabsContent>

        <TabsContent
          id="lease-tabpanel-documents"
          role="tabpanel"
          aria-labelledby="lease-tab-documents"
          value="documents"
          className="space-y-6"
        >
          {/* Document Management */}
          <LeaseDocuments lease={lease} onUpdate={fetchLease} />
        </TabsContent>

        {!isTenant && (
          <TabsContent
            id="lease-tabpanel-settings"
            role="tabpanel"
            aria-labelledby="lease-tab-settings"
            value="settings"
            className="space-y-6"
          >
            <Card>
              <CardHeader>
                <CardTitle>{t("leases.details.settings.title")}</CardTitle>
                <CardDescription>
                  {t("leases.details.settings.description")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Status Management */}
                <div>
                  <h4 className="font-medium mb-3">
                    {t("leases.details.status.title")}
                  </h4>
                  <LeaseStatusChanger lease={lease} onUpdate={fetchLease} />
                </div>

                {/* Lease Capabilities */}
                <div>
                  <h4 className="font-medium mb-3">
                    {t("leases.details.status.availableActionsTitle")}
                  </h4>
                  <LeaseCapabilities lease={lease} />
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

    </div>
  );
}
