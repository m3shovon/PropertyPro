"use client";

/**
 * LeaseLedger — the single billing view for a lease (Payments tab).
 *
 * Industry-standard lease ledger (Buildium/DoorLoop/TenantCloud pattern):
 * one chronological table of charges (invoices) and payments (receipts)
 * with a running balance, headed by a small stat strip and exactly one
 * payment-recording entry point. Invoice is the charge document; payments
 * are recorded against invoices via PaymentRecordDialog, never created
 * standalone here.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  CheckCircle,
  DollarSign,
  Eye,
  FilePlus2,
  HandCoins,
  Receipt,
  RefreshCw,
  ScrollText,
  TriangleAlert,
} from "lucide-react";
import PaymentRecordDialog from "@/components/invoice/PaymentRecordDialog";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";
import { InvoiceStatus, PaymentStatus } from "@/types";

interface LedgerInvoice {
  _id: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  status: string;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  lineItems?: Array<{ description: string; amount: number; type: string }>;
  tenantId?: { firstName?: string | null; lastName?: string | null } | null;
  leaseId?: { _id: string } | string | null;
}

interface LedgerPayment {
  _id: string;
  amount: number;
  amountPaid?: number;
  status: string;
  paymentMethod?: string;
  dueDate?: string;
  paidDate?: string;
  description?: string;
}

interface LedgerRow {
  key: string;
  date: Date;
  kind: "charge" | "payment";
  description: string;
  amount: number;
  /** Cancelled charges stay visible but do not move the balance. */
  countsTowardBalance: boolean;
  balance: number;
  invoice?: LedgerInvoice;
  method?: string;
}

interface LeaseLedgerProps {
  /** Scope the ledger to a single lease (lease details Payments tab). */
  leaseId?: string;
  /**
   * Scope the ledger to a tenant across all of their leases (tenant details
   * Payments tab). Ignored when leaseId is provided.
   */
  tenantId?: string;
  /** Called after anything that changes billing state (payment, generation). */
  onChanged?: () => void;
}

/** Statuses a payment can be recorded against (scheduled = prepaying rent). */
const OPEN_STATUSES = new Set<string>([
  InvoiceStatus.SCHEDULED,
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
]);

/** Statuses whose balance is owed NOW — scheduled charges aren't due yet. */
const DUE_STATUSES = new Set<string>([
  InvoiceStatus.ISSUED,
  InvoiceStatus.PARTIAL,
  InvoiceStatus.OVERDUE,
]);

function humanizeMethod(method?: string): string {
  if (!method) return "";
  return method
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function LeaseLedger({ leaseId, tenantId, onChanged }: LeaseLedgerProps) {
  const router = useRouter();
  const { isTenant, isLoading: authLoading } = useAuthorization();
  const { t, formatCurrency, formatDate } = useLocalizationContext();

  const [invoices, setInvoices] = useState<LedgerInvoice[]>([]);
  const [payments, setPayments] = useState<LedgerPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | "charges" | "payments">(
    "all",
  );
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [invoiceForPayment, setInvoiceForPayment] =
    useState<LedgerInvoice | null>(null);

  const fetchLedger = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        // Both invoice routes nest rows as { data: { invoices, pagination } }.
        const invoiceSelector = (json: any) => ({
          rows: Array.isArray(json?.data?.invoices) ? json.data.invoices : [],
          hasNext:
            typeof json?.data?.pagination?.hasNext === "boolean"
              ? json.data.pagination.hasNext
              : Number(json?.data?.pagination?.page || 0) <
                Number(json?.data?.pagination?.pages || 0),
        });
        // Lease scope wins; otherwise fall back to the tenant-wide scope.
        const scope: Record<string, string> = leaseId
          ? { leaseId }
          : { tenantId: tenantId ?? "" };
        // status=all: the ledger needs the full history, including paid
        // invoices /api/invoices hides by default. Tenants lack the
        // financial_management permission that route requires, so they read
        // their own invoices from /api/tenant/invoices (no leaseId filter
        // there — scope client-side; a tenant's invoice count is small).
        const invoicePromise = isTenant
          ? fetchAllPages<LedgerInvoice>(
              "/api/tenant/invoices",
              { status: "all" },
              invoiceSelector,
            ).then((rows) =>
              leaseId
                ? rows.filter((invoice) => {
                    const rowLeaseId =
                      typeof invoice.leaseId === "object"
                        ? invoice.leaseId?._id
                        : invoice.leaseId;
                    return String(rowLeaseId) === leaseId;
                  })
                : rows,
            )
          : fetchAllPages<LedgerInvoice>(
              "/api/invoices",
              { ...scope, status: "all" },
              invoiceSelector,
            );
        const paymentSelector = (json: any) => ({
          rows: Array.isArray(json?.data) ? json.data : [],
          hasNext:
            Number(json?.pagination?.page || 0) <
            Number(json?.pagination?.totalPages || 0),
        });
        const [invoiceRows, paymentRows] = await Promise.all([
          invoicePromise,
          fetchAllPages<LedgerPayment>(
            "/api/payments",
            scope,
            paymentSelector,
          ),
        ]);
        setInvoices(invoiceRows);
        setPayments(paymentRows);
      } catch {
        showSimpleError("Load Error", t("leases.ledger.toasts.loadError"));
      } finally {
        setLoading(false);
      }
    },
    [leaseId, tenantId, isTenant, t],
  );

  useEffect(() => {
    // Wait for the access profile: fetching as the wrong role 403s.
    if (authLoading) return;
    fetchLedger();
  }, [authLoading, fetchLedger]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchLedger(true);
    setRefreshing(false);
  };

  const handleBillingChanged = () => {
    fetchLedger(true);
    onChanged?.();
  };

  // Ensure the lease's invoices exist (idempotent) — invoices generate
  // themselves from lease terms; this is only a catch-up for older leases.
  const handleGenerateInvoices = async () => {
    setGenerating(true);
    try {
      const res = await fetch(`/api/leases/${leaseId}/payment-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoGenerateInvoices: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error);
      }
      const count = data?.data?.details?.invoicesGenerated ?? 0;
      showSimpleSuccess(
        t("leases.ledger.toasts.generateSuccessTitle"),
        count > 0
          ? t("leases.ledger.toasts.generateSuccess", {
              values: { count },
            })
          : t("leases.ledger.toasts.generateUpToDate"),
      );
      handleBillingChanged();
    } catch {
      showSimpleError(
        t("leases.ledger.toasts.generateErrorTitle"),
        t("leases.ledger.toasts.generateError"),
      );
    } finally {
      setGenerating(false);
    }
  };

  const summary = useMemo(() => {
    const active = invoices.filter(
      (invoice) => invoice.status !== InvoiceStatus.CANCELLED,
    );
    // Only balances already due — the whole lease term may exist up front as
    // scheduled invoices, and those aren't owed yet.
    const outstanding = active
      .filter((invoice) => DUE_STATUSES.has(invoice.status))
      .reduce((sum, invoice) => sum + (invoice.balanceRemaining || 0), 0);
    const overdue = active
      .filter((invoice) => invoice.status === InvoiceStatus.OVERDUE)
      .reduce((sum, invoice) => sum + (invoice.balanceRemaining || 0), 0);
    // Receipts are the canonical proof of money collected. Invoice amountPaid
    // misses valid unapplied/prepaid receipts and can therefore under-report
    // this lease's actual payment history.
    const totalPaid = payments
      .filter((payment) => payment.status === PaymentStatus.PAID)
      .reduce(
        (sum, payment) => sum + (payment.amountPaid ?? payment.amount ?? 0),
        0,
      );
    const nextDue = active
      .filter((invoice) => (invoice.balanceRemaining || 0) > 0)
      .sort(
        (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
      )[0];
    return { outstanding, overdue, totalPaid, nextDue };
  }, [invoices, payments]);

  const rows = useMemo<LedgerRow[]>(() => {
    const charges: LedgerRow[] = invoices.map((invoice) => ({
      key: `inv-${invoice._id}`,
      date: new Date(invoice.dueDate || invoice.issueDate),
      kind: "charge",
      description:
        invoice.lineItems?.map((item) => item.description).join(", ") ||
        t("leases.ledger.row.invoiceFallback", {
          values: { number: invoice.invoiceNumber },
        }),
      amount: invoice.totalAmount || 0,
      // Cancelled never counts; scheduled charges haven't posted yet, so they
      // stay visible (muted) without moving the running balance.
      countsTowardBalance: DUE_STATUSES.has(invoice.status) ||
        invoice.status === InvoiceStatus.PAID,
      balance: 0,
      invoice,
    }));

    const receipts: LedgerRow[] = payments
      .filter((payment) => payment.status === PaymentStatus.PAID)
      .map((payment) => ({
        key: `pay-${payment._id}`,
        date: new Date(payment.paidDate || payment.dueDate || 0),
        kind: "payment" as const,
        description:
          payment.description || t("leases.ledger.row.paymentDesc"),
        amount: payment.amountPaid ?? payment.amount ?? 0,
        countsTowardBalance: true,
        balance: 0,
        method: payment.paymentMethod,
      }));

    // Chronological, charges before payments on the same instant, then a
    // running balance the way a bank statement computes it.
    const merged = [...charges, ...receipts].sort((a, b) => {
      const diff = a.date.getTime() - b.date.getTime();
      if (diff !== 0) return diff;
      if (a.kind !== b.kind) return a.kind === "charge" ? -1 : 1;
      return a.key.localeCompare(b.key);
    });
    let balance = 0;
    for (const row of merged) {
      if (row.countsTowardBalance) {
        balance += row.kind === "charge" ? row.amount : -row.amount;
      }
      row.balance = balance;
    }
    // Newest activity first, matching the app's other lists.
    return merged.reverse();
  }, [invoices, payments, t]);

  const visibleRows = useMemo(() => {
    if (typeFilter === "charges")
      return rows.filter((row) => row.kind === "charge");
    if (typeFilter === "payments")
      return rows.filter((row) => row.kind === "payment");
    return rows;
  }, [rows, typeFilter]);

  const currentBalance = rows.length > 0 ? rows[0].balance : 0;

  // One payment entry point: the oldest invoice still carrying a balance
  // (auto-apply-to-oldest, the industry default).
  const oldestOpenInvoice = useMemo(
    () =>
      invoices
        .filter(
          (invoice) =>
            OPEN_STATUSES.has(invoice.status) &&
            (invoice.balanceRemaining || 0) > 0,
        )
        .sort(
          (a, b) =>
            new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
        )[0] ?? null,
    [invoices],
  );

  const openRecordDialog = (invoice: LedgerInvoice) => {
    setInvoiceForPayment(invoice);
    setPaymentDialogOpen(true);
  };

  const statusBadge = (invoice: LedgerInvoice) => {
    switch (invoice.status) {
      case InvoiceStatus.PAID:
        return (
          <StatusBadge
            status={invoice.status}
            label={t("leases.invoices.status.paid")}
          />
        );
      case InvoiceStatus.PARTIAL:
        return (
          <StatusBadge
            status={invoice.status}
            label={t("leases.invoices.status.partial")}
          />
        );
      case InvoiceStatus.OVERDUE: {
        const daysOverdue = Math.max(
          0,
          Math.floor(
            (Date.now() - new Date(invoice.dueDate).getTime()) /
              (1000 * 60 * 60 * 24),
          ),
        );
        return (
          <StatusBadge
            status={invoice.status}
            label={
              daysOverdue > 0
                ? `${t("leases.invoices.status.overdue")} (${daysOverdue}d)`
                : t("leases.invoices.status.overdue")
            }
          />
        );
      }
      case InvoiceStatus.CANCELLED:
        return (
          <StatusBadge
            status={invoice.status}
            label={t("leases.invoices.status.cancelled")}
          />
        );
      case InvoiceStatus.SCHEDULED:
        return (
          <StatusBadge
            status={invoice.status}
            label={t("leases.invoices.status.scheduled")}
          />
        );
      default:
        return (
          <StatusBadge
            status={invoice.status}
            label={t("leases.invoices.status.issued")}
          />
        );
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-28 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stat strip — balance is the number everything reconciles to */}
      <AnalyticsCardGrid className="lg:grid-cols-4">
        <AnalyticsCard
          title={t("leases.ledger.stats.outstanding")}
          value={formatCurrency(summary.outstanding)}
          description={t("leases.ledger.stats.outstandingDesc")}
          icon={DollarSign}
          iconColor={summary.outstanding > 0 ? "warning" : "success"}
        />
        <AnalyticsCard
          title={t("leases.ledger.stats.overdue")}
          value={formatCurrency(summary.overdue)}
          description={t("leases.ledger.stats.overdueDesc")}
          icon={TriangleAlert}
          iconColor={summary.overdue > 0 ? "error" : "success"}
        />
        <AnalyticsCard
          title={t("leases.ledger.stats.nextDue")}
          value={
            summary.nextDue
              ? formatCurrency(summary.nextDue.balanceRemaining)
              : t("leases.ledger.stats.nextDueNone")
          }
          description={
            summary.nextDue ? formatDate(summary.nextDue.dueDate) : undefined
          }
          icon={CalendarClock}
          iconColor="info"
        />
        <AnalyticsCard
          title={t("leases.ledger.stats.totalPaid")}
          value={formatCurrency(summary.totalPaid)}
          description={t("leases.ledger.stats.totalPaidDesc")}
          icon={CheckCircle}
          iconColor="success"
        />
      </AnalyticsCardGrid>

      {/* The ledger */}
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <ScrollText className="h-5 w-5" />
              {t("leases.ledger.title")}
            </CardTitle>
            <CardDescription>{t("leases.ledger.subtitle")}</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={typeFilter}
              onValueChange={(value) =>
                setTypeFilter(value as typeof typeFilter)
              }
            >
              <SelectTrigger className="w-37.5">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t("leases.ledger.filter.all")}
                </SelectItem>
                <SelectItem value="charges">
                  {t("leases.ledger.filter.charges")}
                </SelectItem>
                <SelectItem value="payments">
                  {t("leases.ledger.filter.payments")}
                </SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="icon"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label={t("leases.ledger.refresh")}
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
            </Button>
            {!isTenant && (
              <Button
                onClick={() =>
                  oldestOpenInvoice && openRecordDialog(oldestOpenInvoice)
                }
                disabled={!oldestOpenInvoice}
                className="flex items-center gap-2"
              >
                <HandCoins className="h-4 w-4" />
                {t("leases.ledger.recordPayment")}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {visibleRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-4 py-12 text-center">
              <div className="p-4 rounded-full bg-muted/50">
                <Receipt className="h-10 w-10 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <p className="font-semibold text-lg">
                  {t("leases.ledger.empty.title")}
                </p>
                <p className="text-sm text-muted-foreground max-w-md">
                  {isTenant
                    ? t("leases.ledger.empty.tenant")
                    : t("leases.ledger.empty.description")}
                </p>
              </div>
              {/* Invoice generation is lease-term-driven, so it only exists
                  in lease scope — the tenant-wide ledger has no single term
                  to generate from. */}
              {!isTenant && rows.length === 0 && Boolean(leaseId) && (
                <Button
                  onClick={handleGenerateInvoices}
                  disabled={generating}
                  className="flex items-center gap-2"
                >
                  <FilePlus2 className="h-4 w-4" />
                  {generating
                    ? t("leases.ledger.empty.generating")
                    : t("leases.ledger.empty.generate")}
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("leases.ledger.table.date")}</TableHead>
                    <TableHead>
                      {t("leases.ledger.table.description")}
                    </TableHead>
                    <TableHead className="text-right">
                      {t("leases.ledger.table.amount")}
                    </TableHead>
                    {typeFilter === "all" && (
                      <TableHead className="text-right">
                        {t("leases.ledger.table.balance")}
                      </TableHead>
                    )}
                    <TableHead>{t("leases.ledger.table.status")}</TableHead>
                    <TableHead className="text-right">
                      {t("leases.ledger.table.actions")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRows.map((row) => (
                    <TableRow
                      key={row.key}
                      className={
                        row.countsTowardBalance ? "" : "opacity-50"
                      }
                    >
                      <TableCell className="whitespace-nowrap">
                        {formatDate(row.date)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {row.kind === "charge" ? (
                            <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ArrowDownLeft className="h-4 w-4 shrink-0 text-success" />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium truncate max-w-[320px]">
                              {row.description}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {row.kind === "charge"
                                ? row.invoice?.invoiceNumber
                                : humanizeMethod(row.method) ||
                                  t("leases.ledger.row.payment")}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell
                        className={`text-right font-semibold whitespace-nowrap ${
                          row.kind === "payment" ? "text-success" : ""
                        }`}
                      >
                        {row.kind === "payment" ? "-" : ""}
                        {formatCurrency(row.amount)}
                      </TableCell>
                      {typeFilter === "all" && (
                        <TableCell className="text-right whitespace-nowrap text-muted-foreground">
                          {formatCurrency(row.balance)}
                        </TableCell>
                      )}
                      <TableCell>
                        {row.kind === "charge" && row.invoice ? (
                          statusBadge(row.invoice)
                        ) : (
                          <StatusBadge
                            status="paid"
                            label={t("leases.ledger.row.payment")}
                          />
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {row.kind === "charge" && row.invoice && (
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={t("leases.ledger.actions.view")}
                              onClick={() =>
                                router.push(
                                  `/dashboard/leases/invoices/${row.invoice!._id}`,
                                )
                              }
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            {!isTenant &&
                              OPEN_STATUSES.has(row.invoice.status) &&
                              (row.invoice.balanceRemaining || 0) > 0 && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={t(
                                    "leases.ledger.actions.record",
                                  )}
                                  onClick={() =>
                                    openRecordDialog(row.invoice!)
                                  }
                                >
                                  <HandCoins className="h-4 w-4" />
                                </Button>
                              )}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {typeFilter === "all" && (
                <div className="flex items-center justify-end gap-3 border-t mt-2 pt-4 pr-2">
                  <span className="text-sm font-medium text-muted-foreground">
                    {t("leases.ledger.currentBalance")}
                  </span>
                  <span
                    className={`text-lg font-bold ${
                      currentBalance > 0 ? "text-warning" : "text-success"
                    }`}
                  >
                    {formatCurrency(currentBalance)}
                  </span>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <PaymentRecordDialog
        open={paymentDialogOpen}
        onOpenChange={setPaymentDialogOpen}
        invoice={invoiceForPayment}
        onPaymentRecorded={handleBillingChanged}
      />
    </div>
  );
}
