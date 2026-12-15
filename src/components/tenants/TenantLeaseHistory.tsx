"use client";

/**
 * TenantLeaseHistory — the Leases tab of the tenant details page.
 *
 * Splits the tenant's leases into the active lease(s), rendered as rich
 * summary cards with term progress, and every previous/inactive lease in a
 * compact history table. Archived leases are fetched too so the history is
 * complete even after finance archiving.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ArrowUpRight,
  CalendarRange,
  DoorOpen,
  FileSignature,
  MapPin,
  Plus,
} from "lucide-react";
import { LeaseStatus } from "@/types";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { showSimpleError } from "@/lib/toast-notifications";

interface TenantLease {
  _id: string;
  leaseNumber?: string;
  startDate: string;
  endDate: string;
  status: string;
  archivedAt?: string | null;
  terms?: { rentAmount?: number } | null;
  propertyId?: {
    _id?: string;
    name?: string;
    address?: unknown;
  } | null;
  unit?: { unitNumber?: string } | null;
}

interface TenantLeaseHistoryProps {
  tenantId: string;
  className?: string;
}

function formatAddress(address: unknown): string {
  if (typeof address === "string") return address;
  if (address && typeof address === "object") {
    const { street, city, state, zipCode } = address as Record<
      string,
      string | undefined
    >;
    return [street, city, [state, zipCode].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

function termProgress(lease: TenantLease): number {
  const start = new Date(lease.startDate).getTime();
  const end = new Date(lease.endDate).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }
  const elapsed = ((Date.now() - start) / (end - start)) * 100;
  return Math.min(100, Math.max(0, Math.round(elapsed)));
}

function daysRemaining(lease: TenantLease): number {
  const end = new Date(lease.endDate).getTime();
  if (!Number.isFinite(end)) return 0;
  return Math.ceil((end - Date.now()) / (1000 * 60 * 60 * 24));
}

export default function TenantLeaseHistory({
  tenantId,
  className,
}: TenantLeaseHistoryProps) {
  const { t, formatDate, formatCurrency } = useLocalizationContext();
  const { isCompanyStaff } = useAuthorization();
  const [leases, setLeases] = useState<TenantLease[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchLeases = useCallback(async () => {
    try {
      setLoading(true);
      // Terminated/expired leases can be archived away from the default
      // list, so fetch both buckets to show the complete history.
      const [activeRes, archivedRes] = await Promise.all([
        fetch(`/api/leases?tenantId=${tenantId}&limit=100`),
        fetch(`/api/leases?tenantId=${tenantId}&limit=100&archived=true`),
      ]);
      const [activeJson, archivedJson] = await Promise.all([
        activeRes.json().catch(() => null),
        archivedRes.json().catch(() => null),
      ]);
      if (!activeRes.ok || !activeJson?.success) {
        throw new Error(activeJson?.error || "Failed to load leases");
      }
      const toArray = (json: any): TenantLease[] =>
        Array.isArray(json?.data) ? json.data : [];
      const merged = [...toArray(activeJson), ...toArray(archivedJson)];
      const unique = new Map(merged.map((lease) => [lease._id, lease]));
      setLeases(
        Array.from(unique.values()).sort(
          (a, b) =>
            new Date(b.startDate).getTime() - new Date(a.startDate).getTime(),
        ),
      );
    } catch {
      showSimpleError(
        t("tenants.details.leases.errorTitle"),
        t("tenants.details.leases.error"),
      );
    } finally {
      setLoading(false);
    }
  }, [tenantId, t]);

  useEffect(() => {
    fetchLeases();
  }, [fetchLeases]);

  const currentLeases = leases.filter(
    (lease) => lease.status === LeaseStatus.ACTIVE,
  );
  const previousLeases = leases.filter(
    (lease) => lease.status !== LeaseStatus.ACTIVE,
  );

  if (loading) {
    return (
      <div className={`space-y-6 ${className ?? ""}`}>
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  if (leases.length === 0) {
    return (
      <Card className={className}>
        <CardContent>
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-center">
            <div className="p-4 rounded-full bg-muted/50">
              <FileSignature className="h-10 w-10 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <p className="font-semibold text-lg">
                {t("tenants.details.leases.empty.title")}
              </p>
              <p className="text-sm text-muted-foreground max-w-md">
                {t("tenants.details.leases.empty.description")}
              </p>
            </div>
            {isCompanyStaff && (
              <Button asChild className="flex items-center gap-2">
                <Link href="/dashboard/leases/new">
                  <Plus className="h-4 w-4" />
                  {t("tenants.details.leases.newLease")}
                </Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className={`space-y-6 ${className ?? ""}`}>
      {/* Current lease(s) — highlighted */}
      {currentLeases.length > 0 && (
        <div className="space-y-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {t("tenants.details.leases.currentSection")}
          </h3>
          {currentLeases.map((lease) => {
            const progress = termProgress(lease);
            const remaining = daysRemaining(lease);
            return (
              <Card
                key={lease._id}
                className="border-primary/30 bg-primary/[0.02]"
              >
                <CardContent className="space-y-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-lg font-semibold truncate">
                          {lease.propertyId?.name ||
                            t("tenants.labels.notAvailable")}
                        </h4>
                        <StatusBadge
                          status={lease.status}
                          label={t("leases.status.active")}
                        />
                      </div>
                      {formatAddress(lease.propertyId?.address) && (
                        <p className="text-sm text-muted-foreground flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          {formatAddress(lease.propertyId?.address)}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        {lease.unit?.unitNumber && (
                          <span className="flex items-center gap-1">
                            <DoorOpen className="h-3.5 w-3.5" />
                            {t("tenants.details.leases.unitLabel", {
                              values: { unit: lease.unit.unitNumber },
                            })}
                          </span>
                        )}
                        <span className="flex items-center gap-1">
                          <CalendarRange className="h-3.5 w-3.5" />
                          {formatDate(lease.startDate)} –{" "}
                          {formatDate(lease.endDate)}
                        </span>
                        {lease.leaseNumber && (
                          <span className="font-mono text-xs">
                            {lease.leaseNumber}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-left sm:text-right space-y-2">
                      <div>
                        <p className="text-2xl font-bold">
                          {formatCurrency(lease.terms?.rentAmount || 0)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {t("tenants.details.leases.perMonth")}
                        </p>
                      </div>
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/dashboard/leases/${lease._id}`}>
                          {t("tenants.details.leases.viewLease")}
                          <ArrowUpRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {t("tenants.details.leases.termProgress", {
                          values: { percent: progress },
                        })}
                      </span>
                      {remaining > 0 && (
                        <span>
                          {t("tenants.details.leases.daysRemaining", {
                            values: { days: remaining },
                          })}
                        </span>
                      )}
                    </div>
                    <Progress value={progress} className="h-2" />
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Previous / inactive leases */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileSignature className="h-5 w-5" />
            {t("tenants.details.leases.previousSection")}
          </CardTitle>
          <CardDescription>
            {t("tenants.details.leases.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {previousLeases.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("tenants.details.leases.noPrevious")}
            </p>
          ) : (
            <div className="border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      {t("tenants.details.leases.columns.lease")}
                    </TableHead>
                    <TableHead>
                      {t("tenants.details.leases.columns.property")}
                    </TableHead>
                    <TableHead>
                      {t("tenants.details.leases.columns.period")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("tenants.details.leases.columns.rent")}
                    </TableHead>
                    <TableHead>
                      {t("tenants.details.leases.columns.status")}
                    </TableHead>
                    <TableHead className="w-12" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {previousLeases.map((lease) => (
                    <TableRow key={lease._id}>
                      <TableCell className="font-mono text-xs">
                        {lease.leaseNumber || lease._id.slice(-8)}
                      </TableCell>
                      <TableCell>
                        <div className="min-w-0">
                          <p className="font-medium truncate max-w-[220px]">
                            {lease.propertyId?.name ||
                              t("tenants.labels.notAvailable")}
                          </p>
                          <p className="text-xs text-muted-foreground truncate max-w-[220px]">
                            {[
                              lease.unit?.unitNumber
                                ? t("tenants.details.leases.unitLabel", {
                                    values: { unit: lease.unit.unitNumber },
                                  })
                                : null,
                              formatAddress(lease.propertyId?.address) || null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {formatDate(lease.startDate)} –{" "}
                        {formatDate(lease.endDate)}
                      </TableCell>
                      <TableCell className="text-right font-medium whitespace-nowrap">
                        {formatCurrency(lease.terms?.rentAmount || 0)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge status={lease.status} />
                          {lease.archivedAt && (
                            <Badge variant="outline" className="text-xs">
                              {t("tenants.details.leases.archived")}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button asChild variant="ghost" size="icon">
                          <Link
                            href={`/dashboard/leases/${lease._id}`}
                            aria-label={t("tenants.details.leases.viewLease")}
                          >
                            <ArrowUpRight className="h-4 w-4" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
