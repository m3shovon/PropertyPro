"use client";

import Link from "next/link";
import { useEffect, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeftRight,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Calendar,
  FileText,
  CreditCard,
  Receipt,
  ExternalLink,
  FileSpreadsheet,
  ArrowUpDown,
  Download,
  Loader2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AnalyticsCard,
  AnalyticsCardGrid,
} from "@/components/analytics/AnalyticsCard";
import { TransactionType } from "@/types";
import GlobalSearch from "@/components/ui/global-search";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { GlobalPagination } from "@/components/ui/global-pagination";
import { DataTable, DataTableColumn } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import type { IUnifiedTransaction, ITransactionSummary } from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { toast } from "sonner";
import {
  signedTransactionAmount,
  TRANSACTION_CATEGORY_FILTERS,
} from "@/lib/transactions/transaction-algorithms";

interface TransactionResponse {
  success: boolean;
  data: {
    transactions: IUnifiedTransaction[];
    summary: ITransactionSummary;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const EMPTY_TRANSACTION_SUMMARY: ITransactionSummary = {
  totalIncome: 0,
  totalExpenses: 0,
  netAmount: 0,
  outstanding: 0,
  transactionCount: 0,
};

export default function TransactionsPage() {
  const { isTenant } = useAuthorization();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, formatCurrency, formatDate } = useLocalizationContext();

  // State
  const [transactions, setTransactions] = useState<IUnifiedTransaction[]>([]);
  const [summary, setSummary] = useState<ITransactionSummary>(
    EMPTY_TRANSACTION_SUMMARY,
  );
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(parseInt(searchParams.get("page") || "1"));
  const [limit, setLimit] = useState(
    parseInt(searchParams.get("limit") || "12"),
  );
  const [totalPages, setTotalPages] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [search, setSearch] = useState(searchParams.get("search") || "");
  const [typeFilter, setTypeFilter] = useState(
    searchParams.get("type") || "all",
  );
  const [categoryFilter, setCategoryFilter] = useState(
    searchParams.get("category") || "all",
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [isExporting, setIsExporting] = useState(false);
  const paymentRecordsView = searchParams.get("view") === "payments";

  const buildQueryParams = useCallback(
    (pageValue: number, limitValue: number) => {
      const params = new URLSearchParams();
      params.set("page", pageValue.toString());
      params.set("limit", limitValue.toString());
      params.set("sortOrder", sortOrder);
      if (paymentRecordsView) params.set("view", "payments");
      if (search) params.set("search", search);
      if (typeFilter && typeFilter !== "all") params.set("type", typeFilter);
      if (categoryFilter && categoryFilter !== "all")
        params.set("category", categoryFilter);
      return params;
    },
    [categoryFilter, paymentRecordsView, search, sortOrder, typeFilter],
  );

  // Fetch transactions
  const fetchTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const params = buildQueryParams(page, limit);
      const res = await fetch(`/api/accounting/transactions?${params}`);
      const data: TransactionResponse = await res.json();

      if (data?.success) {
        setTransactions(data?.data?.transactions ?? []);
        setSummary(data?.data?.summary ?? EMPTY_TRANSACTION_SUMMARY);
        setTotalPages(data?.pagination?.totalPages ?? 1);
        setTotalItems(data?.pagination?.total ?? 0);
      }
    } catch (error) {
      console.error("Failed to fetch transactions:", error);
    } finally {
      setLoading(false);
    }
  }, [buildQueryParams, limit, page]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  // Navigate to source document
  const handleRowClick = (transaction: IUnifiedTransaction) => {
    if (transaction.sourceType === "payment") {
      router.push(`/dashboard/payments/${transaction.sourceId}`);
    } else if (transaction.sourceType === "refund") {
      router.push(`/dashboard/payments/${transaction.sourceId}`);
    } else if (transaction.sourceType === "invoice") {
      router.push(`/dashboard/accounting/invoices/${transaction.sourceId}`);
    } else if (transaction.sourceType === "expense") {
      router.push(`/dashboard/accounting/expenses/${transaction.sourceId}`);
    }
  };

  const getTransactionTypeLabel = (type?: string | null) => {
    const normalizedType = (type ?? "unknown").toLowerCase();
    return t(`transactions.types.${normalizedType}`, {
      defaultValue:
        normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1),
    });
  };

  const getCategoryLabel = (category?: string | null) => {
    const normalizedCategory = (category ?? "unknown").toLowerCase();
    return t(`transactions.categories.${normalizedCategory}`, {
      defaultValue: normalizedCategory.replace(/_/g, " "),
    });
  };

  const getStatusLabel = (status?: string | null) => {
    const normalizedStatus = (status ?? "unknown").toLowerCase();
    return t(`transactions.status.${normalizedStatus}`, {
      defaultValue: normalizedStatus.replace(/_/g, " "),
    });
  };

  const getSourceTypeLabel = (sourceType?: string | null) => {
    const normalizedSourceType = (sourceType ?? "transaction").toLowerCase();
    return t(`transactions.sourceTypes.${normalizedSourceType}`, {
      defaultValue:
        normalizedSourceType.charAt(0).toUpperCase() +
        normalizedSourceType.slice(1),
    });
  };

  const escapeCsvValue = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return "";
    const normalized = String(value);
    if (
      normalized.includes(",") ||
      normalized.includes('"') ||
      normalized.includes("\n")
    ) {
      return `"${normalized.replace(/"/g, '""')}"`;
    }
    return normalized;
  };

  const getSignedAmount = (transaction: IUnifiedTransaction) => {
    return signedTransactionAmount(
      transaction.type,
      Number(transaction.amount ?? 0),
    );
  };

  const buildStatementCsv = (statementTransactions: IUnifiedTransaction[]) => {
    const header = [
      "Date",
      "Transaction Type",
      "Source",
      "Category",
      "Description",
      "Reference",
      "Tenant",
      "Property",
      "Amount",
      "Status",
    ];

    const rows = statementTransactions.map((transaction) => {
      const tenantName = transaction.tenantId
        ? `${transaction.tenantId.firstName || ""} ${
            transaction.tenantId.lastName || ""
          }`.trim()
        : "";
      const signedAmount = getSignedAmount(transaction);

      return [
        transaction.date ? formatDate(transaction.date) : "",
        getTransactionTypeLabel(transaction.type),
        getSourceTypeLabel(transaction.sourceType),
        getCategoryLabel(transaction.category),
        transaction.description || "",
        transaction.reference || "",
        tenantName,
        transaction.propertyId?.name || "",
        signedAmount.toFixed(2),
        getStatusLabel(transaction.status),
      ];
    });

    return [header, ...rows]
      .map((row) => row.map((cell) => escapeCsvValue(cell)).join(","))
      .join("\n");
  };

  const handleStatementExport = async () => {
    setIsExporting(true);
    try {
      const exportLimit = 100;
      let currentPage = 1;
      let totalPageCount = 1;
      const allTransactions: IUnifiedTransaction[] = [];

      while (currentPage <= totalPageCount) {
        const params = buildQueryParams(currentPage, exportLimit);
        const response = await fetch(`/api/accounting/transactions?${params}`);
        if (!response.ok) {
          throw new Error("Failed to fetch transactions for export");
        }

        const data: TransactionResponse = await response.json();
        if (!data?.success) {
          throw new Error("Invalid export payload");
        }

        const pageTransactions = data?.data?.transactions ?? [];
        allTransactions.push(...pageTransactions);
        totalPageCount = Math.max(
          data?.pagination?.totalPages ?? currentPage,
          1,
        );
        currentPage += 1;
      }

      if (allTransactions.length === 0) {
        toast.info(
          t("transactions.export.noData", {
            defaultValue: "No transactions available to export",
          }),
        );
        return;
      }

      const csvContent = buildStatementCsv(allTransactions);
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const exportDate = new Date().toISOString().split("T")[0];

      link.href = url;
      link.download = `transactions-statement-${exportDate}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success(
        t("transactions.export.success", {
          defaultValue: "Statement exported successfully",
        }),
      );
    } catch (error) {
      console.error("Failed to export transaction statement:", error);
      toast.error(
        t("transactions.export.error", {
          defaultValue: "Failed to export statement",
        }),
      );
    } finally {
      setIsExporting(false);
    }
  };

  // Source type icon
  const getSourceIcon = (sourceType?: string | null) => {
    switch (sourceType?.toLowerCase()) {
      case "payment":
        return <CreditCard className="h-4 w-4" />;
      case "invoice":
        return <FileText className="h-4 w-4" />;
      case "expense":
        return <Receipt className="h-4 w-4" />;
      case "bill":
        return <Receipt className="h-4 w-4" />;
      default:
        return <ArrowLeftRight className="h-4 w-4" />;
    }
  };

  // Table columns
  const columns: DataTableColumn<IUnifiedTransaction>[] = [
    {
      id: "date",
      header: t("transactions.table.date", { defaultValue: "Date" }),
      cell: (row) => (
        <div className="flex items-center gap-2 text-sm">
          <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
          <span>{row.date ? formatDate(row.date) : "—"}</span>
        </div>
      ),
      width: "min-w-[130px]",
    },
    {
      id: "transaction",
      header: t("transactions.table.transaction", {
        defaultValue: "Transaction",
      }),
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
            aria-hidden="true"
          >
            {getSourceIcon(row?.sourceType)}
          </span>
          <div className="min-w-0">
            <div
              className="max-w-75 truncate text-sm font-medium text-foreground"
              title={row?.description ?? "—"}
            >
              {row?.description || "—"}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="truncate capitalize">
                {getCategoryLabel(row?.category)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">
                {getSourceTypeLabel(row?.sourceType)}
              </span>
            </div>
          </div>
        </div>
      ),
      width: "min-w-[260px]",
    },
    {
      id: "property",
      header: t("transactions.table.property", { defaultValue: "Property" }),
      cell: (row) =>
        row.propertyId ? (
          <Link
            href={`/dashboard/properties/${row.propertyId._id}`}
            className="group block max-w-45 truncate text-sm text-foreground transition-colors"
          >
            <span className="transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
              {row.propertyId?.name || "—"}
            </span>
          </Link>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
      visibility: "md",
      width: "min-w-[170px]",
    },
    {
      id: "tenant",
      header: t("transactions.table.tenant", { defaultValue: "Tenant" }),
      cell: (row) =>
        row.tenantId ? (
          <Link
            href={`/dashboard/tenants/${row.tenantId._id}`}
            className="group inline-flex text-sm text-foreground transition-colors"
          >
            <span className="transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
              {row.tenantId?.firstName || "—"} {row.tenantId?.lastName || ""}
            </span>
          </Link>
        ) : (
          <span className="text-muted-foreground text-sm">—</span>
        ),
      visibility: "lg",
      width: "min-w-[150px]",
    },
    {
      id: "status",
      header: t("transactions.table.status", { defaultValue: "Status" }),
      cell: (row) => (
        <StatusBadge status={row?.status} label={getStatusLabel(row?.status)} />
      ),
      width: "min-w-[110px]",
    },
    {
      id: "amount",
      header: t("transactions.table.amount", { defaultValue: "Amount" }),
      cell: (row) => {
        const signedAmount = getSignedAmount(row);
        const sign = signedAmount > 0 ? "+" : signedAmount < 0 ? "-" : "";
        const colorClass =
          signedAmount < 0
            ? "text-error"
            : signedAmount > 0
              ? "text-success"
              : "text-foreground";

        return (
          <span
            className={`whitespace-nowrap text-sm font-semibold tabular-nums ${colorClass}`}
          >
            {sign}
            {formatCurrency(Math.abs(signedAmount))}
          </span>
        );
      },
      align: "right",
      width: "min-w-[130px]",
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0"
          aria-label={`${t("transactions.actions.viewDetails", {
            defaultValue: "View transaction details",
          })}: ${row?.description || row?.reference || "—"}`}
          title={t("transactions.actions.viewDetails", {
            defaultValue: "View transaction details",
          })}
          onClick={(e) => {
            e.stopPropagation();
            handleRowClick(row);
          }}
        >
          <ExternalLink className="h-4 w-4" />
        </Button>
      ),
      width: "w-10",
      align: "center",
    },
  ];

  // Settled rows are already constrained to confirmed paid/partial movements,
  // so their operational record status is secondary to the amount received.
  // Keep status in Payment Records where pending, failed, and refunded states
  // drive the user's next action.
  const visibleColumns = columns.filter((column) => {
    if (isTenant && column.id === "tenant") return false;
    if (!paymentRecordsView && column.id === "status") return false;
    return true;
  });

  const hasActiveFilters =
    !!search ||
    (!paymentRecordsView && typeFilter !== "all") ||
    categoryFilter !== "all";

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {paymentRecordsView
              ? t("transactions.views.paymentRecords", {
                  defaultValue: "Payment Records",
                })
              : t("nav.accounting.transactions", {
                  defaultValue: "Transactions",
                })}
          </h1>
          <p className="text-sm text-muted-foreground">
            {paymentRecordsView
              ? t("transactions.header.paymentRecordsSubtitle", {
                  defaultValue:
                    "Audit receipts, refunds, gateway attempts, and legacy payment records",
                })
              : t("transactions.header.bankSubtitle", {
                  defaultValue: "Confirmed bank-level money movement only",
                })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isTenant && (
            <Button variant="outline" size="sm" asChild>
              <Link
                href={
                  paymentRecordsView
                    ? "/dashboard/accounting/transactions"
                    : "/dashboard/accounting/transactions?view=payments"
                }
              >
                {paymentRecordsView ? (
                  <ArrowLeftRight className="h-4 w-4 mr-2" />
                ) : (
                  <Receipt className="h-4 w-4 mr-2" />
                )}
                {paymentRecordsView
                  ? t("transactions.views.settled", {
                      defaultValue: "Settled Transactions",
                    })
                  : t("transactions.views.paymentRecords", {
                      defaultValue: "Payment Records",
                    })}
              </Link>
            </Button>
          )}
          {!isTenant && paymentRecordsView && (
            <Button size="sm" asChild>
              <Link href="/dashboard/payments/record">
                <CreditCard className="h-4 w-4 mr-2" />
                {t("payments.actions.recordPayment", {
                  defaultValue: "Record Payment",
                })}
              </Link>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
          >
            <ArrowUpDown className="h-4 w-4 mr-2" />
            {sortOrder === "desc"
              ? t("transactions.sort.newestFirst", {
                  defaultValue: "Newest First",
                })
              : t("transactions.sort.oldestFirst", {
                  defaultValue: "Oldest First",
                })}
          </Button>
        </div>
      </div>

      {/* Stats Cards */}
      <AnalyticsCardGrid className="lg:grid-cols-3">
        <AnalyticsCard
          title={t(
            paymentRecordsView
              ? "transactions.stats.totalReceived"
              : "transactions.stats.cashInflows",
            {
              defaultValue: paymentRecordsView
                ? "Total Received"
                : "Cash Inflows",
            },
          )}
          value={formatCurrency(summary.totalIncome)}
          icon={TrendingUp}
          iconColor="success"
          description={t("transactions.stats.transactionCount", {
            defaultValue: "{count} transactions",
            values: { count: summary.transactionCount },
          })}
        />
        {!paymentRecordsView && (
          <AnalyticsCard
            title={t("transactions.stats.cashOutflows", {
              defaultValue: "Cash Outflows",
            })}
            value={formatCurrency(summary.totalExpenses)}
            icon={TrendingDown}
            iconColor="error"
          />
        )}
        <AnalyticsCard
          title={
            paymentRecordsView
              ? t("transactions.stats.paymentRecords", {
                  defaultValue: "Payment Records",
                })
              : t("transactions.stats.netAmount", {
                  defaultValue: "Net Amount",
                })
          }
          value={
            paymentRecordsView
              ? summary.transactionCount
              : formatCurrency(summary.netAmount)
          }
          icon={paymentRecordsView ? Receipt : DollarSign}
          iconColor="primary"
        />
        {paymentRecordsView && (
          <AnalyticsCard
            title={t("transactions.stats.receivedNet", {
              defaultValue: "Net Received",
            })}
            value={formatCurrency(summary.netAmount)}
            icon={DollarSign}
            iconColor="success"
          />
        )}
      </AnalyticsCardGrid>

      {/* Transactions Table with Integrated Filters */}
      <Card className="gap-2">
        <CardHeader>
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-100 dark:border-blue-800">
                <FileSpreadsheet className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {paymentRecordsView
                    ? t("transactions.views.paymentRecords", {
                        defaultValue: "Payment Records",
                      })
                    : t("nav.accounting.transactions", {
                        defaultValue: "Transactions",
                      })}
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {paymentRecordsView
                    ? t("transactions.header.paymentRecordsSubtitle", {
                        defaultValue:
                          "Audit receipts, refunds, gateway attempts, and legacy payment records",
                      })
                    : t("transactions.header.bankSubtitle", {
                        defaultValue:
                          "Confirmed bank-level money movement only",
                      })}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleStatementExport}
              disabled={loading || isExporting}
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Download className="h-4 w-4 mr-2" />
              )}
              {t("transactions.actions.exportStatement", {
                defaultValue: "Statement Export",
              })}
            </Button>
          </div>

          <div className="flex flex-col gap-4 p-4 bg-gray-50/50 dark:bg-gray-800/50 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3">
              <GlobalSearch
                placeholder={t("transactions.filters.searchPlaceholder", {
                  defaultValue: "Search transactions...",
                })}
                initialValue={search}
                debounceDelay={300}
                onSearch={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
                isLoading={loading}
                className="flex-1 min-w-0"
                inputClassName="h-10 border-gray-200 dark:border-gray-700 focus:border-blue-400 dark:focus:border-blue-500 focus:ring-1 focus:ring-blue-400 dark:focus:ring-blue-500 bg-white dark:bg-gray-800"
                ariaLabel={t("transactions.filters.searchAriaLabel", {
                  defaultValue: "Search transactions",
                })}
              />

              {!paymentRecordsView && (
                <Select
                  value={typeFilter}
                  onValueChange={(val) => {
                    setTypeFilter(val);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="w-42.5 h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                    <SelectValue
                      placeholder={t("transactions.filters.allTypes", {
                        defaultValue: "All Types",
                      })}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("transactions.filters.allTypes", {
                        defaultValue: "All Types",
                      })}
                    </SelectItem>
                    <SelectItem value={TransactionType.INCOME}>
                      {getTransactionTypeLabel(TransactionType.INCOME)}
                    </SelectItem>
                    <SelectItem value={TransactionType.EXPENSE}>
                      {getTransactionTypeLabel(TransactionType.EXPENSE)}
                    </SelectItem>
                    <SelectItem value={TransactionType.CREDIT}>
                      {t("transactions.filters.refunds", {
                        defaultValue: "Refunds",
                      })}
                    </SelectItem>
                  </SelectContent>
                </Select>
              )}

              <Select
                value={categoryFilter}
                onValueChange={(val) => {
                  setCategoryFilter(val);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-42.5 h-10 border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                  <SelectValue
                    placeholder={t("transactions.filters.allCategories", {
                      defaultValue: "All Categories",
                    })}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {t("transactions.filters.allCategories", {
                      defaultValue: "All Categories",
                    })}
                  </SelectItem>
                  {TRANSACTION_CATEGORY_FILTERS.map((category) => (
                    <SelectItem key={category} value={category}>
                      {getCategoryLabel(category)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setTypeFilter("all");
                    setCategoryFilter("all");
                    setPage(1);
                  }}
                  className="h-10 px-3 text-gray-500 hover:text-gray-700"
                >
                  <X className="h-4 w-4 mr-1" />
                  {t("transactions.filters.clear", { defaultValue: "Clear" })}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <DataTable
            columns={visibleColumns}
            data={transactions}
            loading={loading}
            getRowKey={(row) => row.id}
            onRowClick={handleRowClick}
            emptyState={{
              icon: (
                <ArrowLeftRight className="h-12 w-12 text-muted-foreground" />
              ),
              title: t("transactions.empty.title", {
                defaultValue: "No transactions found",
              }),
              description: hasActiveFilters
                ? t("transactions.empty.filtered", {
                    defaultValue: "Try adjusting your filters",
                  })
                : t("transactions.empty.default", {
                    defaultValue:
                      "Transactions will appear here once payments or invoices are created",
                  }),
            }}
          />
          {!loading && totalItems > 0 && (
            <GlobalPagination
              currentPage={page}
              totalPages={totalPages}
              totalItems={totalItems}
              pageSize={limit}
              onPageChange={setPage}
              onPageSizeChange={(newLimit) => {
                setLimit(newLimit);
                setPage(1);
              }}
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
