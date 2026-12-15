"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  ArrowLeft,
  Printer,
  Download,
  Mail,
  Pencil,
  Trash2,
  CreditCard,
  FileText,
} from "lucide-react";
import {
  downloadInvoiceAsPDFDirect,
  printInvoiceDirect,
} from "@/lib/invoice-print";
import { useState, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import PaymentRecordDialog from "@/components/invoice/PaymentRecordDialog";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { CommunicationHistory } from "@/components/communications/CommunicationHistory";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { getCompanyInfo, type CompanyInfo } from "@/lib/utils/company-info";
import {
  formatInvoicePropertyLine,
  getInvoiceUnitNumber,
} from "@/lib/invoice/invoice-shared";
import InvoiceDocument, {
  statusPillClasses,
  type InvoiceDocumentData,
} from "./InvoiceDocument";

interface InvoiceLineItem {
  description: string;
  amount: number;
  type: string;
  quantity?: number;
  unitPrice?: number;
  dueDate?: string;
}

interface Invoice {
  _id: string;
  invoiceNumber: string;
  tenantId: {
    _id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone?: string;
  } | null;
  propertyId: {
    _id: string;
    name: string;
    address:
      | {
          street: string;
          city: string;
          state: string;
          zipCode: string;
          country: string;
        }
      | string;
  } | null;
  unitId?: string;
  unitNumber?: string;
  leaseId: {
    _id: string;
    startDate: string;
    endDate: string;
    terms?: { rentAmount: number };
  } | null;
  issueDate: string;
  dueDate: string;
  status: string;
  subtotal: number;
  taxAmount?: number;
  discountAmount?: number;
  totalAmount: number;
  amountPaid: number;
  balanceRemaining: number;
  lineItems: InvoiceLineItem[];
  notes?: string;
  emailSent?: boolean;
  emailSentDate?: string;
}

/**
 * The single invoice details experience (accounting design) shared by
 * /dashboard/accounting/invoices/[id] and /dashboard/leases/invoices/[id].
 * Staff get Print/Download/Email/Edit/Delete/Collect; tenants get
 * Print/Download/Pay Now. Branding is always dynamic (settings).
 */
export default function InvoiceDetailsView({ basePath }: { basePath: string }) {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, formatCurrency } = useLocalizationContext();
  const { isTenant } = useAuthorization();
  const invoiceId = params.id as string;

  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [companyInfo, setCompanyInfo] = useState<CompanyInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [collectOpen, setCollectOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!invoiceId) return;
    fetchInvoiceDetails();
    (async () => {
      setCompanyInfo(await getCompanyInfo());
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId]);

  // Finalize gateway redirects (Stripe checkout / PayPal) that land back on
  // this page with payment=… query params.
  useEffect(() => {
    const paymentParam = searchParams.get("payment");
    const sessionId = searchParams.get("session_id");
    const provider = searchParams.get("provider");
    const paypalToken = searchParams.get("token");
    if (!invoiceId || !paymentParam) return;

    const refreshAndClearRedirect = () => {
      fetchInvoiceDetails();
      router.replace(`${basePath}/${invoiceId}`);
    };

    const finalizeGatewayRedirect = async (
      url: string,
      body: Record<string, string>,
    ) => {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = await response.json().catch(() => null);
        if (
          !response.ok ||
          !result?.success ||
          result?.data?.payment?.status !== "paid"
        ) {
          throw new Error(
            result?.error || "The payment has not completed yet.",
          );
        }
        showSimpleSuccess(
          "Payment received",
          "Your payment has been processed.",
        );
      } catch (error) {
        console.error("Gateway payment finalization failed:", error);
        showSimpleError(
          "Payment not completed",
          error instanceof Error
            ? error.message
            : "The payment could not be confirmed.",
        );
      } finally {
        refreshAndClearRedirect();
      }
    };

    if (paymentParam === "success" && provider === "paypal" && paypalToken) {
      void finalizeGatewayRedirect(
        `/api/invoices/${invoiceId}/paypal/capture-order`,
        { orderId: paypalToken },
      );
    } else if (paymentParam === "success" && sessionId) {
      void finalizeGatewayRedirect(
        `/api/invoices/${invoiceId}/checkout-session/reconcile`,
        { sessionId },
      );
    } else if (paymentParam === "canceled") {
      showSimpleError("Payment canceled", "The checkout was canceled.");
      refreshAndClearRedirect();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId, searchParams]);

  const fetchInvoiceDetails = async () => {
    try {
      setLoading(true);
      const response = await fetch(`/api/invoices/${invoiceId}`);
      const data = await response.json();
      if (data?.success && data?.data) {
        setInvoice(data.data);
      } else {
        showSimpleError(
          "Load Error",
          data?.error || t("leases.invoices.details.toasts.fetchError"),
        );
        router.push(basePath);
      }
    } catch {
      showSimpleError(
        "Load Error",
        t("leases.invoices.details.toasts.fetchError"),
      );
      router.push(basePath);
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = async () => {
    if (!invoice) return;
    setActionLoading("print");
    try {
      await printInvoiceDirect(invoice, companyInfo ?? getCompanyInfo());
    } catch (error) {
      console.error(error);
      showSimpleError(
        "Preview Failed",
        t("leases.invoices.details.toasts.previewError"),
      );
    } finally {
      setActionLoading(null);
    }
  };

  const handleDownload = async () => {
    if (!invoice) return;
    setActionLoading("download");
    try {
      await downloadInvoiceAsPDFDirect(invoice, companyInfo ?? getCompanyInfo());
      showSimpleSuccess(
        "Download Complete",
        t("leases.invoices.details.toasts.downloadSuccess"),
      );
    } catch (error) {
      console.error(error);
      showSimpleError(
        "Download Failed",
        t("leases.invoices.details.toasts.downloadError"),
      );
    } finally {
      setActionLoading(null);
    }
  };

  const handleEmail = async () => {
    if (!invoice?.tenantId?.email) {
      showSimpleError("No Recipient", "Tenant email is not available.");
      return;
    }
    setActionLoading("email");
    try {
      const res = await fetch("/api/invoices/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoiceId: invoice._id,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showSimpleSuccess("Email Sent", t("leases.invoices.toasts.emailSuccess"));
        fetchInvoiceDetails();
      } else {
        throw new Error(data?.error || "Email failed");
      }
    } catch (error) {
      showSimpleError(
        "Email Failed",
        error instanceof Error
          ? error.message
          : t("leases.invoices.toasts.emailError"),
      );
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelete = async () => {
    if (!invoice) return;
    try {
      setDeleting(true);
      const res = await fetch(`/api/invoices/${invoice._id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        showSimpleSuccess("Invoice Deleted", "");
        router.push(basePath);
      } else {
        throw new Error(data?.error || "Delete failed");
      }
    } catch {
      showSimpleError("Delete Failed", "Could not delete invoice.");
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-4xl p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-7 w-72" />
            <Skeleton className="h-4 w-48" />
          </div>
          <Skeleton className="h-10 w-32" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-120" />
      </div>
    );
  }

  if (!invoice) {
    return (
      <div className="mx-auto w-full max-w-4xl p-6">
        <div className="rounded-lg bg-card p-12 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
          <FileText className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <h3 className="mb-2 text-lg font-semibold">
            {t("leases.invoices.details.notFound.title")}
          </h3>
          <p className="mb-4 text-muted-foreground">
            {t("leases.invoices.details.notFound.description")}
          </p>
          <Button onClick={() => router.push(basePath)}>
            {t("leases.invoices.details.notFound.backButton")}
          </Button>
        </div>
      </div>
    );
  }

  const tenantName = invoice.tenantId
    ? `${invoice.tenantId?.firstName || ""} ${
        invoice.tenantId?.lastName || ""
      }`.trim() || "—"
    : "—";
  const headerSubtitle =
    invoice.lineItems?.[0]?.description || invoice.propertyId?.name || "";
  const isEditable =
    invoice.status !== "paid" && invoice.status !== "cancelled";
  const unitNumber = getInvoiceUnitNumber(invoice);

  const documentData: InvoiceDocumentData = {
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    billTo: {
      name: tenantName,
      phone: invoice.tenantId?.phone,
      email: invoice.tenantId?.email,
      propertyLine: invoice.propertyId
        ? formatInvoicePropertyLine(invoice.propertyId, unitNumber) || "—"
        : undefined,
    },
    unitNumber,
    lineItems: invoice.lineItems || [],
    subtotal: invoice.subtotal ?? 0,
    taxAmount: invoice.taxAmount,
    discountAmount: invoice.discountAmount,
    totalAmount: invoice.totalAmount ?? 0,
    amountPaid: invoice.amountPaid,
    balanceRemaining: invoice.balanceRemaining,
    notes: invoice.notes,
  };

  return (
    <div className="mx-auto w-full max-w-4xl p-6 space-y-4">
      {/* Top bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {invoice.invoiceNumber}
            </h1>
            <Badge
              variant="outline"
              className={`inline-flex h-6 items-center justify-center px-2.5 py-0 leading-none capitalize ${statusPillClasses(invoice.status)}`}
            >
              {invoice.status || "unknown"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {tenantName}
            {headerSubtitle ? ` • ${headerSubtitle}` : ""}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => router.push(basePath)}
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Invoices
        </Button>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={handlePrint}
          disabled={actionLoading === "print"}
        >
          <Printer className="mr-2 h-4 w-4" />
          Print
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={handleDownload}
          disabled={actionLoading === "download"}
        >
          <Download className="mr-2 h-4 w-4" />
          Download
        </Button>
        {!isTenant && (
          <>
            {/* An invoice that has already gone out asks before sending a
                second copy — the tenant-facing symptom of an accidental
                resend is indistinguishable from a system fault. */}
            {invoice.emailSent ? (
              <ConfirmationDialog
                title="Resend this invoice?"
                description={
                  invoice.emailSentDate
                    ? `Invoice ${invoice.invoiceNumber} was already emailed to the tenant on ${new Date(
                        invoice.emailSentDate,
                      ).toLocaleString()}. Sending again will deliver a second copy.`
                    : `Invoice ${invoice.invoiceNumber} has already been emailed to the tenant. Sending again will deliver a second copy.`
                }
                confirmText="Send again"
                cancelText="Cancel"
                onConfirm={handleEmail}
                loading={actionLoading === "email"}
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={actionLoading === "email"}
                >
                  <Mail className="mr-2 h-4 w-4" />
                  Email
                </Button>
              </ConfirmationDialog>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={handleEmail}
                disabled={actionLoading === "email"}
              >
                <Mail className="mr-2 h-4 w-4" />
                Email
              </Button>
            )}
            {isEditable && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => router.push(`${basePath}/${invoice._id}/edit`)}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </Button>
            )}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-700"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete invoice?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will void invoice {invoice.invoiceNumber} and remove it
                    from active invoice views. Invoices with recorded payments
                    cannot be voided.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={deleting}>
                    Cancel
                  </AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleDelete}
                    disabled={deleting}
                    className="bg-red-600 text-white hover:bg-red-700"
                  >
                    {deleting ? "Deleting…" : "Delete"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <Button
              size="sm"
              className="ml-auto bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => setCollectOpen(true)}
              disabled={(invoice.balanceRemaining ?? 0) <= 0}
            >
              <CreditCard className="mr-2 h-4 w-4" />
              Collect Payment
            </Button>
          </>
        )}
        {isTenant && (invoice.balanceRemaining ?? 0) > 0 && (
          <Button
            size="sm"
            className="ml-auto bg-emerald-600 text-white hover:bg-emerald-700"
            onClick={() =>
              router.push(`/dashboard/payments/pay-rent?invoiceId=${invoice._id}`)
            }
          >
            <CreditCard className="mr-2 h-4 w-4" />
            {t("leases.invoices.details.quickActions.payNow", {
              defaultValue: "Pay Now",
              amount: formatCurrency(invoice.balanceRemaining ?? 0),
            })}
          </Button>
        )}
      </div>

      {!isTenant && invoice.emailSentDate && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Mail className="h-3.5 w-3.5" />
          Last emailed {new Date(invoice.emailSentDate).toLocaleString()}
        </p>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
          <p className="text-xs text-muted-foreground">Invoice Total</p>
          <p className="mt-1 text-2xl font-semibold">
            {formatCurrency(invoice.totalAmount ?? 0)}
          </p>
        </div>
        <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
          <p className="text-xs text-muted-foreground">Collected</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-600">
            {formatCurrency(invoice.amountPaid ?? 0)}
          </p>
        </div>
        <div
          className={`rounded-lg p-4 ${
            (invoice.balanceRemaining ?? 0) > 0
              ? "border border-amber-200 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-900/20"
              : "bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none"
          }`}
        >
          <p className="text-xs text-muted-foreground">Outstanding</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700 dark:text-amber-300">
            {formatCurrency(invoice.balanceRemaining ?? 0)}
          </p>
        </div>
      </div>

      {/* Invoice document */}
      <InvoiceDocument invoice={documentData} companyInfo={companyInfo} />

      {/* What the tenant has actually been sent about this invoice — the
          answer to "did they get it?" and "how many times?". Staff only. */}
      {!isTenant && (
        <CommunicationHistory
          invoiceId={invoice._id}
          title="Email history"
          description="Every email sent to the tenant about this invoice, automatic or manual."
          pageSize={5}
        />
      )}

      {!isTenant && (
        <PaymentRecordDialog
          open={collectOpen}
          onOpenChange={setCollectOpen}
          invoice={{
            _id: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            totalAmount: invoice.totalAmount ?? 0,
            amountPaid: invoice.amountPaid ?? 0,
            balanceRemaining: invoice.balanceRemaining ?? 0,
            tenantId: invoice.tenantId
              ? {
                  firstName: invoice.tenantId?.firstName || "",
                  lastName: invoice.tenantId?.lastName || "",
                }
              : null,
          }}
          onPaymentRecorded={() => {
            setCollectOpen(false);
            fetchInvoiceDetails();
          }}
        />
      )}
    </div>
  );
}
