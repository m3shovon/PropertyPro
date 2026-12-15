"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { toast } from "sonner";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  CreditCard,
  Building2,
  Calendar,
  DollarSign,
  AlertTriangle,
  CheckCircle,
  Receipt,
  Download,
} from "lucide-react";
import Link from "next/link";
import { InvoiceStatus } from "@/types";
import { PayPalPayButton } from "@/components/payments/paypal-pay-button";
import { RazorpayPayButton } from "@/components/payments/razorpay-pay-button";
import { PaystackPayButton } from "@/components/payments/paystack-pay-button";
import { StripeCheckoutButton } from "@/components/payments/stripe-checkout-button";
import { usePaymentGatewayStatus } from "@/hooks/usePaymentGatewayStatus";
import { downloadInvoiceAsPDFDirect, PrintableInvoice } from "@/lib/invoice-print";
import {
  normalizeInvoiceForPrint,
  UNPAID_INVOICE_STATUSES,
} from "@/lib/invoice/invoice-shared";
import { fetchAllPages } from "@/lib/fetch-all-pages";
import { useAuthorization } from "@/hooks/useAuthorization";

// ============================================================================
// INTERFACES
// ============================================================================

interface InvoiceLineItemLite {
  description: string;
  amount?: number;
  type?: string;
  quantity?: number;
  unitPrice?: number;
}

// A tenant-payable invoice, as returned by /api/tenant/invoices. In the v2.3
// invoice-centric model the invoice IS the charge, so "what a tenant owes" is
// the set of unpaid invoices (issued / partial / overdue), not Payment docs.
interface PayableInvoice {
  _id: string;
  invoiceNumber: string;
  unitNumber?: string;
  status: string;
  issueDate?: string;
  dueDate: string;
  category?: string;
  subtotal?: number;
  taxAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  notes?: string;
  daysOverdue?: number;
  lineItems?: InvoiceLineItemLite[];
  propertyId?: {
    _id?: string;
    name?: string;
    address?:
      | {
          street?: string;
          city?: string;
          state?: string;
          zipCode?: string;
          [key: string]: any;
        }
      | string;
  } | null;
  leaseId?: {
    _id?: string;
    startDate?: string;
    endDate?: string;
  } | null;
  tenantId?: {
    firstName?: string;
    lastName?: string;
    email?: string;
  };
}

interface TenantLease {
  _id: string;
  leaseNumber: string;
  propertyId: {
    _id: string;
    name: string;
    address: {
      street: string;
      city: string;
      state: string;
      zipCode: string;
    };
  };
  terms: {
    rentAmount: number;
    securityDeposit: number;
    lateFee: number;
  };
  startDate: string;
  endDate: string;
  status: string;
}

interface PaymentSummary {
  totalPaid?: number;
  totalPending?: number;
  totalOverdue?: number;
  totalOutstanding?: number;
  paymentsThisMonth?: number;
  paymentsThisYear?: number;
  averagePaymentAmount?: number;
  onTimePaymentRate?: number;
  nextPaymentDue?: {
    amount: number;
    dueDate: string;
    daysUntilDue: number;
  } | null;
  statistics?: {
    totalPayments?: number;
    paidPayments?: number;
    pendingInvoices?: number;
    overdueInvoices?: number;
  };
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const isOverdue = (dueDate: string | Date): boolean => {
  const due = dueDate instanceof Date ? dueDate : new Date(dueDate);
  if (Number.isNaN(due.getTime())) return false;
  return due < new Date();
};

const formatAddress = (
  address?: NonNullable<PayableInvoice["propertyId"]>["address"]
): string => {
  if (!address) return "N/A";
  if (typeof address === "string") return address;
  const parts = [address.street, address.city, address.state, address.zipCode]
    .filter(Boolean)
    .map((part) => part?.toString().trim())
    .filter(Boolean);
  return parts.length ? parts.join(", ") : "N/A";
};

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function TenantPayRentPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const { isTenant } = useAuthorization();
  const { t, formatCurrency, formatDate } = useLocalizationContext();

  // State management
  const [payableInvoices, setPayableInvoices] = useState<PayableInvoice[]>([]);
  const [currentLease, setCurrentLease] = useState<TenantLease | null>(null);
  const [paymentSummary, setPaymentSummary] = useState<PaymentSummary | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<PayableInvoice | null>(
    null
  );
  const [showPaymentDialog, setShowPaymentDialog] = useState(false);

  // Authentication check
  useEffect(() => {
    if (status === "loading") return;

    if (!session) {
      router.push("/auth/signin");
      return;
    }

    if (!isTenant) {
      toast.error(t("payments.payRent.toasts.accessDenied"));
      router.push("/dashboard");
      return;
    }
  }, [session, status, isTenant, router, t]);

  // Fetch tenant payment data
  useEffect(() => {
    if (session?.user && isTenant) {
      fetchTenantPaymentData();
    }
  }, [session, isTenant]);

  const fetchTenantPaymentData = async () => {
    try {
      setIsLoading(true);
      setError(null);

      // Walk every page of the tenant's UNPAID invoices only (status=unpaid is
      // filtered server-side), so the walk is bounded to the payable set — a
      // bare first-page fetch could let older paid invoices crowd out unpaid
      // ones and wrongly show "all caught up".
      const [allInvoices, summaryRes, dashboardRes] = await Promise.all([
        fetchAllPages<PayableInvoice>(
          "/api/tenant/invoices",
          { status: "unpaid", sortBy: "dueDate", sortOrder: "asc" },
          (json) => ({
            rows: Array.isArray(json?.data?.invoices)
              ? json.data.invoices
              : [],
            hasNext: Boolean(json?.data?.pagination?.hasNext),
          })
        ),
        fetch("/api/tenant/payments/summary"),
        fetch("/api/tenant/dashboard"),
      ]);

      if (!summaryRes.ok) {
        throw new Error("Failed to fetch payment summary");
      }
      if (!dashboardRes.ok) {
        throw new Error("Failed to fetch tenant dashboard data");
      }

      const [summaryData, dashboardData] = await Promise.all([
        summaryRes.json(),
        dashboardRes.json(),
      ]);

      const unpaid = allInvoices.filter(
        (invoice) =>
          (UNPAID_INVOICE_STATUSES as string[]).includes(invoice.status) &&
          (invoice.balanceRemaining ?? 0) > 0
      );

      setPayableInvoices(unpaid);
      setPaymentSummary(summaryData?.data || null);
      setCurrentLease(dashboardData.data?.currentLease || null);

      // Arriving from an invoice's "Pay Now" (?invoiceId=…) preselects that
      // invoice and opens the payment dialog directly.
      const targetId = new URLSearchParams(window.location.search).get(
        "invoiceId"
      );
      if (targetId) {
        const target = unpaid.find((invoice) => invoice._id === targetId);
        if (target) {
          setSelectedInvoice(target);
          setShowPaymentDialog(true);
        }
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Failed to load payment data";
      setError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setIsLoading(false);
    }
  };

  const buildPrintableInvoice = (
    invoice: PayableInvoice
  ): PrintableInvoice | null => {
    const normalizedInvoice = normalizeInvoiceForPrint(
      {
        ...invoice,
        lineItems:
          Array.isArray(invoice.lineItems) && invoice.lineItems.length > 0
            ? invoice.lineItems
            : [
                {
                  description:
                    invoice.category
                      ?.replace(/_/g, " ")
                      .replace(/\b\w/g, (l) => l.toUpperCase()) || "Charge",
                  amount: invoice.totalAmount,
                  quantity: 1,
                  unitPrice: invoice.totalAmount,
                  total: invoice.totalAmount,
                  type: invoice.category,
                },
              ],
      },
      { fallbackStatus: invoice.status }
    );

    return normalizedInvoice as PrintableInvoice;
  };

  const handleDownloadInvoice = async (invoice: PayableInvoice) => {
    try {
      const printable = buildPrintableInvoice(invoice);
      if (!printable) {
        throw new Error(t("payments.payRent.toasts.invoiceNotAvailable"));
      }

      // Fetch company info from display settings for dynamic branding.
      const { getCompanyInfo } = await import("@/lib/utils/company-info");
      const companyInfo = await getCompanyInfo();

      const normalizedPrintable = normalizeInvoiceForPrint(printable, {
        companyInfo: companyInfo || undefined,
      }) as PrintableInvoice;

      await downloadInvoiceAsPDFDirect(normalizedPrintable);
      toast.success(t("payments.payRent.toasts.invoiceDownloaded"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("payments.payRent.toasts.downloadFailed")
      );
    }
  };

  // Loading state
  if (status === "loading" || isLoading) {
    return <PayRentPageSkeleton />;
  }

  // Error state
  if (error) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">
              {t("payments.payRent.header.title")}
            </h1>
            <p className="text-sm text-muted-foreground">
              {t("payments.payRent.header.subtitle")}
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="flex items-center justify-center py-12">
            <div className="text-center">
              <AlertTriangle className="h-12 w-12 text-destructive mx-auto mb-4" />
              <h3 className="text-lg font-semibold mb-2">
                {t("payments.payRent.error.title")}
              </h3>
              <p className="text-muted-foreground mb-4">{error}</p>
              <Button onClick={fetchTenantPaymentData}>
                {t("payments.payRent.error.tryAgain")}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("payments.payRent.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("payments.payRent.header.subtitle")}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Link href="/dashboard/payments/history" className="w-full sm:w-auto">
            <Button variant="outline" className="w-full sm:w-auto">
              <Receipt className="mr-2 h-4 w-4" />
              {t("payments.payRent.header.paymentHistory")}
            </Button>
          </Link>
        </div>
      </div>

      {/* Payment Summary Cards */}
      {paymentSummary && (
        <AnalyticsCardGrid className="md:grid-cols-2 lg:grid-cols-4">
          <AnalyticsCard
            title={t("payments.payRent.stats.totalOwed")}
            value={formatCurrency(paymentSummary.totalOutstanding || 0)}
            description={`${paymentSummary.statistics?.overdueInvoices || 0} ${t("payments.payRent.stats.overduePayments")}`}
            icon={DollarSign}
            iconColor="error"
          />
          <AnalyticsCard
            title={t("payments.payRent.stats.paymentsMade")}
            value={paymentSummary.paymentsThisYear ?? 0}
            description={t("payments.payRent.stats.thisYear")}
            icon={CheckCircle}
            iconColor="success"
          />
          <AnalyticsCard
            title={t("payments.payRent.stats.nextPayment")}
            value={
              paymentSummary.nextPaymentDue?.dueDate
                ? formatDate(paymentSummary.nextPaymentDue.dueDate)
                : t("payments.common.na")
            }
            description={
              paymentSummary.nextPaymentDue
                ? `${t("payments.payRent.stats.amount")} ${formatCurrency(
                    paymentSummary.nextPaymentDue.amount
                  )}`
                : t("payments.payRent.stats.dueDate")
            }
            icon={Calendar}
            iconColor="warning"
          />
          <AnalyticsCard
            title={t("payments.payRent.stats.currentRent")}
            value={
              currentLease
                ? formatCurrency(currentLease.terms.rentAmount)
                : t("payments.common.na")
            }
            description={t("payments.payRent.stats.monthlyRent")}
            icon={Building2}
            iconColor="primary"
          />
        </AnalyticsCardGrid>
      )}

      {/* Current Lease Information */}
      {currentLease && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" />
              {t("payments.payRent.lease.title")}
            </CardTitle>
            <CardDescription>
              {t("payments.payRent.lease.subtitle")}
              <span className="ml-2 font-mono font-semibold text-primary">
                {currentLease.leaseNumber}
              </span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <h4 className="font-semibold mb-2">
                  {t("payments.payRent.lease.propertyDetails")}
                </h4>
                <p className="font-medium">
                  {currentLease.propertyId?.name || t("payments.common.na")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {currentLease.propertyId?.address?.street ||
                    t("payments.common.na")}
                  <br />
                  {currentLease.propertyId?.address?.city || ""},{" "}
                  {currentLease.propertyId?.address?.state || ""}{" "}
                  {currentLease.propertyId?.address?.zipCode || ""}
                </p>
              </div>
              <div>
                <h4 className="font-semibold mb-2">
                  {t("payments.payRent.lease.leaseTerms")}
                </h4>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span>{t("payments.payRent.lease.monthlyRent")}</span>
                    <span className="font-medium">
                      {formatCurrency(currentLease.terms.rentAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("payments.payRent.lease.securityDeposit")}</span>
                    <span className="font-medium">
                      {formatCurrency(currentLease.terms.securityDeposit)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("payments.payRent.lease.lateFee")}</span>
                    <span className="font-medium">
                      {formatCurrency(currentLease.terms.lateFee)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{t("payments.payRent.lease.leasePeriod")}</span>
                    <span className="font-medium">
                      {formatDate(currentLease.startDate)} -{" "}
                      {formatDate(currentLease.endDate)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Outstanding Invoices */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" />
            {t("payments.payRent.pending.title")} ({payableInvoices.length})
          </CardTitle>
          <CardDescription>
            {t("payments.payRent.pending.subtitle")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {payableInvoices.length === 0 ? (
            <div className="text-center py-8">
              <CheckCircle className="h-12 w-12 text-green-500 mx-auto mb-4" />
              <h3 className="text-lg font-semibold mb-2">
                {t("payments.payRent.pending.allCaughtUp")}
              </h3>
              <p className="text-muted-foreground">
                {t("payments.payRent.pending.noPending")}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {payableInvoices.map((invoice) => (
                <InvoiceCard
                  key={invoice._id}
                  invoice={invoice}
                  onPayNow={() => {
                    setSelectedInvoice(invoice);
                    setShowPaymentDialog(true);
                  }}
                  onDownload={() => handleDownloadInvoice(invoice)}
                />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payment Processing Dialog */}
      <PaymentDialog
        invoice={selectedInvoice}
        isOpen={showPaymentDialog}
        onClose={() => {
          setShowPaymentDialog(false);
          setSelectedInvoice(null);
        }}
        onSuccess={() => {
          toast.success(t("payments.payRent.toasts.paymentSuccess"));
          setShowPaymentDialog(false);
          setSelectedInvoice(null);
          fetchTenantPaymentData();
        }}
        onError={() => {
          // The payment component already shows the specific error toast.
        }}
      />
    </div>
  );
}

// ============================================================================
// INVOICE CARD COMPONENT
// ============================================================================

interface InvoiceCardProps {
  invoice: PayableInvoice;
  onPayNow: () => void;
  onDownload: () => void;
}

function InvoiceCard({ invoice, onPayNow, onDownload }: InvoiceCardProps) {
  const { t, formatCurrency, formatDate } = useLocalizationContext();

  const invoiceOverdue =
    invoice.status === InvoiceStatus.OVERDUE || isOverdue(invoice.dueDate);

  const statusBadge = () => {
    if (invoiceOverdue) {
      return (
        <Badge variant="destructive">
          {t("payments.payRent.status.overdue")}
        </Badge>
      );
    }
    if (invoice.status === InvoiceStatus.PARTIAL) {
      return (
        <Badge variant="secondary">
          {t("payments.payRent.status.partial", { defaultValue: "Partial" })}
        </Badge>
      );
    }
    return (
      <Badge variant="secondary">
        {t("payments.payRent.status.pending")}
      </Badge>
    );
  };

  const daysOverdue =
    invoice.daysOverdue ??
    (invoiceOverdue
      ? Math.ceil(
          (new Date().getTime() - new Date(invoice.dueDate).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      : 0);

  return (
    <Card
      className={`transition-all hover:shadow-md ${
        invoiceOverdue ? "border-destructive" : ""
      }`}
    >
      <CardContent className="p-4 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex-1">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3 mb-3">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-muted-foreground" />
                <span className="font-semibold text-sm sm:text-base font-mono">
                  {invoice.invoiceNumber}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {statusBadge()}
                {invoiceOverdue && (
                  <Badge variant="destructive" className="animate-pulse">
                    <AlertTriangle className="h-3 w-3 mr-1" />
                    {t("payments.payRent.status.overdue")}
                  </Badge>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <p className="text-sm text-muted-foreground">
                  {t("payments.payRent.card.property")}
                </p>
                <p className="font-medium">
                  {invoice.propertyId?.name || t("payments.common.na")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatAddress(invoice.propertyId?.address)}
                </p>
              </div>

              <div>
                <p className="text-sm text-muted-foreground">
                  {t("properties.form.units.fields.unitNumber")}
                </p>
                <p className="font-medium">{invoice.unitNumber || "—"}</p>
              </div>

              <div>
                <p className="text-sm text-muted-foreground">
                  {t("payments.payRent.card.dueDate")}
                </p>
                <p
                  className={`font-medium ${
                    invoiceOverdue ? "text-destructive" : ""
                  }`}
                >
                  {formatDate(invoice.dueDate)}
                </p>
                {invoiceOverdue && daysOverdue > 0 && (
                  <p className="text-xs text-destructive">
                    {daysOverdue} {t("payments.payRent.card.daysOverdue")}
                  </p>
                )}
              </div>
            </div>

            {invoice.amountPaid > 0 && (
              <div className="mt-2">
                <p className="text-sm text-muted-foreground">
                  {t("payments.payRent.card.description")}
                </p>
                <p className="text-sm">
                  {formatCurrency(invoice.amountPaid)} /{" "}
                  {formatCurrency(invoice.totalAmount)}{" "}
                  {t("payments.payRent.status.paid").toLowerCase()}
                </p>
              </div>
            )}
          </div>

          <div className="w-full sm:w-auto sm:text-right sm:ml-6">
            <div className="mb-3 sm:mb-2">
              <p className="text-sm text-muted-foreground">
                {t("payments.payRent.card.amountDue")}
              </p>
              <p className="text-xl sm:text-2xl font-bold">
                {formatCurrency(invoice.balanceRemaining)}
              </p>
            </div>

            <div className="flex flex-col gap-2 sm:items-end">
              <Button
                onClick={onPayNow}
                className="w-full sm:w-auto sm:min-w-[140px]"
                variant={invoiceOverdue ? "destructive" : "default"}
                size="sm"
              >
                <CreditCard className="mr-2 h-4 w-4" />
                <span className="hidden sm:inline">
                  {t("payments.payRent.card.pay")}{" "}
                </span>
                {formatCurrency(invoice.balanceRemaining)}
              </Button>
              <Button
                onClick={onDownload}
                variant="ghost"
                size="sm"
                className="w-full sm:w-auto"
              >
                <Download className="mr-2 h-4 w-4" />
                {t("payments.payRent.card.downloadInvoice", {
                  defaultValue: "Invoice",
                })}
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ============================================================================
// PAYMENT DIALOG COMPONENT
// ============================================================================

interface PaymentDialogProps {
  invoice: PayableInvoice | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onError: (error: string) => void;
}

function PaymentDialog({
  invoice,
  isOpen,
  onClose,
  onSuccess,
  onError,
}: PaymentDialogProps) {
  const { t, formatCurrency } = useLocalizationContext();
  const stripeStatus = usePaymentGatewayStatus("stripe");
  const paypalStatus = usePaymentGatewayStatus("paypal");
  const razorpayStatus = usePaymentGatewayStatus("razorpay");
  const paystackStatus = usePaymentGatewayStatus("paystack");

  if (!invoice) return null;

  const amount = invoice.balanceRemaining;
  const label = invoice.invoiceNumber;

  return (
    <AlertDialog open={isOpen} onOpenChange={onClose}>
      <AlertDialogContent className="max-w-2xl">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" />
            {t("payments.payRent.dialog.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("payments.payRent.dialog.subtitle")}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-4">
          {/* Payment Summary */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t("payments.payRent.dialog.summaryTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                <div className="flex justify-between">
                  <span>{t("payments.payRent.dialog.paymentType")}</span>
                  <span className="font-medium font-mono">{label}</span>
                </div>
                <div className="flex justify-between">
                  <span>{t("payments.payRent.dialog.property")}</span>
                  <span className="font-medium">
                    {invoice.propertyId?.name || t("payments.common.na")}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{t("properties.form.units.fields.unitNumber")}</span>
                  <span className="font-medium">
                    {invoice.unitNumber || "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>{t("payments.payRent.dialog.baseAmount")}</span>
                  <span className="font-medium">
                    {formatCurrency(invoice.totalAmount)}
                  </span>
                </div>
                {invoice.amountPaid > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>{t("payments.payRent.status.paid")}</span>
                    <span className="font-medium">
                      -{formatCurrency(invoice.amountPaid)}
                    </span>
                  </div>
                )}
                <div className="border-t pt-2">
                  <div className="flex justify-between text-lg font-bold">
                    <span>{t("payments.payRent.dialog.totalAmount")}</span>
                    <span>{formatCurrency(amount)}</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Payment methods (only configured gateways are shown) */}
          <div className="min-h-[120px] space-y-4">
            {stripeStatus.configured && (
              <StripeCheckoutButton
                createUrl={`/api/invoices/${invoice._id}/checkout-session`}
                createBody={{ amount }}
                label={`${t("payments.payRent.card.pay")} ${formatCurrency(amount)}`}
                loadingLabel={t("common.loading", { defaultValue: "Loading…" })}
                onError={onError}
              />
            )}

            {stripeStatus.configured && paypalStatus.configured && (
              <div className="flex items-center gap-3 text-xs uppercase text-muted-foreground">
                <div className="h-px flex-1 bg-border" />
                <span>or</span>
                <div className="h-px flex-1 bg-border" />
              </div>
            )}

            {paypalStatus.configured && (
              <PayPalPayButton
                createUrl={`/api/invoices/${invoice._id}/paypal/create-order`}
                captureUrl={`/api/invoices/${invoice._id}/paypal/capture-order`}
                createBody={{ amount }}
                currency={paypalStatus.currency}
                onSuccess={onSuccess}
                onError={onError}
              />
            )}

            {razorpayStatus.configured && (
              <RazorpayPayButton
                createUrl={`/api/invoices/${invoice._id}/razorpay/create-order`}
                verifyUrl={`/api/invoices/${invoice._id}/razorpay/verify`}
                createBody={{ amount }}
                label={`${t("payments.payRent.card.pay")} ${formatCurrency(
                  amount
                )} · Razorpay`}
                description={`Invoice ${label}`}
                onSuccess={onSuccess}
                onError={onError}
              />
            )}

            {paystackStatus.configured && (
              <PaystackPayButton
                createUrl={`/api/invoices/${invoice._id}/paystack/initialize`}
                verifyUrl={`/api/invoices/${invoice._id}/paystack/verify`}
                createBody={{ amount }}
                label={`${t("payments.payRent.card.pay")} ${formatCurrency(
                  amount
                )} · Paystack`}
                onSuccess={onSuccess}
                onError={onError}
              />
            )}

            {!stripeStatus.loading &&
              !paypalStatus.loading &&
              !razorpayStatus.loading &&
              !paystackStatus.loading &&
              !stripeStatus.configured &&
              !paypalStatus.configured &&
              !razorpayStatus.configured &&
              !paystackStatus.configured && (
                <p className="text-sm text-muted-foreground">
                  Online payments aren’t available right now. Please contact
                  your property manager.
                </p>
              )}
          </div>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>
            {t("payments.payRent.dialog.cancel")}
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ============================================================================
// SKELETON LOADING COMPONENT
// ============================================================================

function PayRentPageSkeleton() {
  return (
    <div className="space-y-6">
      {/* Header Skeleton */}
      <div className="flex items-center justify-between">
        <div>
          <Skeleton className="h-8 w-32 mb-2" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-10 w-32" />
      </div>

      {/* Summary Cards Skeleton */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[...Array(4)].map((_, i) => (
          <Card key={i}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-4" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-24 mb-1" />
              <Skeleton className="h-3 w-16" />
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Lease Information Skeleton */}
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-32 mb-2" />
          <Skeleton className="h-4 w-48" />
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <Skeleton className="h-5 w-24 mb-2" />
              <Skeleton className="h-4 w-32 mb-1" />
              <Skeleton className="h-3 w-40" />
            </div>
            <div>
              <Skeleton className="h-5 w-20 mb-2" />
              <div className="space-y-2">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="flex justify-between">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-3 w-16" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Outstanding Invoices Skeleton */}
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-40 mb-2" />
          <Skeleton className="h-4 w-56" />
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {[...Array(2)].map((_, i) => (
              <Card key={i}>
                <CardContent className="p-6">
                  <div className="flex items-center justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-2">
                        <Skeleton className="h-4 w-4" />
                        <Skeleton className="h-4 w-20" />
                        <Skeleton className="h-5 w-16" />
                      </div>
                      <div className="grid gap-2 md:grid-cols-2">
                        <div>
                          <Skeleton className="h-3 w-12 mb-1" />
                          <Skeleton className="h-4 w-24 mb-1" />
                          <Skeleton className="h-3 w-32" />
                        </div>
                        <div>
                          <Skeleton className="h-3 w-16 mb-1" />
                          <Skeleton className="h-4 w-20" />
                        </div>
                      </div>
                    </div>
                    <div className="text-right ml-6">
                      <Skeleton className="h-3 w-16 mb-1" />
                      <Skeleton className="h-8 w-20 mb-2" />
                      <Skeleton className="h-10 w-24" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
