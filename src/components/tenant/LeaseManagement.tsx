/**
 * PropertyPro - Lease Management Module
 * Comprehensive lease management interface for tenants with multiple leases
 */

"use client";

import React, { useState, useEffect } from "react";
import { useSession } from "@/lib/auth-client";
import { LeaseStatus } from "@/types";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import LeaseTable, { TenantLease } from "./LeaseTable";
import InvoiceTable, { TenantInvoice } from "./InvoiceTable";
import DocumentManagement from "./DocumentManagement";
import {
  Building2,
  Calendar,
  DollarSign,
  FileText,
  Search,
  RefreshCw,
} from "lucide-react";
import { formatCurrency } from "@/lib/utils/formatting";
import { fetchAllPages } from "@/lib/fetch-all-pages";

interface LeaseManagementProps {
  className?: string;
}

const DUE_INVOICE_STATUSES = new Set(["issued", "partial", "overdue"]);

export default function LeaseManagement({ className }: LeaseManagementProps) {
  const { data: session } = useSession();
  const [leases, setLeases] = useState<TenantLease[]>([]);
  const [invoices, setInvoices] = useState<TenantInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("leases");
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState("endDate");
  const [sortOrder, setSortOrder] = useState("asc");
  const [invoiceLeaseId, setInvoiceLeaseId] = useState<string | null>(null);

  useEffect(() => {
    if (session?.user) {
      fetchLeaseData();
    }
  }, [session]);

  const handleLeaseAction = async (action: string, lease: TenantLease) => {
    switch (action) {
      case "download-agreement": {
        try {
          const response = await fetch(
            `/api/leases/${lease._id}/documents?page=1&limit=1&type=lease`
          );
          const result = await response.json();
          const document = result.data?.documents?.[0];
          if (!response.ok || !document?.fileUrl) {
            throw new Error("No lease agreement is available to download");
          }
          window.open(document.fileUrl, "_blank", "noopener,noreferrer");
        } catch (error) {
          toast.error(
            error instanceof Error
              ? error.message
              : "Unable to download the lease agreement"
          );
        }
        break;
      }
      case "view-invoices":
        setInvoiceLeaseId(lease._id);
        setActiveTab("invoices");
        break;
      case "contact-manager":
        toast.info("Redirecting to Messages...");
        // Redirect to the main Messages module
        window.location.href = "/dashboard/messages";
        break;
      default:
    }
  };

  const handleInvoiceAction = (action: string, invoice: TenantInvoice) => {
    switch (action) {
      case "download-pdf":
        void (async () => {
          try {
            toast.info("Preparing invoice PDF…");
            const res = await fetch(`/api/invoices/${invoice._id}/pdf`);
            if (!res.ok) throw new Error("Failed to generate PDF");
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `invoice-${invoice.invoiceNumber || invoice._id}.pdf`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
          } catch {
            toast.error("Could not download the PDF.");
          }
        })();
        break;
      case "make-payment":
        window.location.href = `/dashboard/payments/pay-rent?invoiceId=${invoice._id}`;
        break;
      default:
    }
  };

  const fetchLeaseData = async () => {
    try {
      setLoading(true);
      // A bare /api/tenant/invoices fetch returns only the default first page
      // (12 rows) — walk all pages so every invoice reaches the table.
      const [leasesResponse, allInvoices] = await Promise.all([
        fetch("/api/tenant/dashboard"),
        fetchAllPages<TenantInvoice>("/api/tenant/invoices", {}, (json) => ({
          rows: Array.isArray(json?.data?.invoices) ? json.data.invoices : [],
          hasNext: Boolean(json?.data?.pagination?.hasNext),
        })),
      ]);

      const leasesData = await leasesResponse.json();

      if (leasesData.success) {
        setLeases(leasesData.data.allLeases || []);
      }

      setInvoices(allInvoices);
    } catch (error) {
      console.error("Error fetching lease data:", error);
      toast.error("Failed to load lease data");
    } finally {
      setLoading(false);
    }
  };

  // const formatCurrency = (amount: number) => {
  //   return new Intl.NumberFormat("en-US", {
  //     style: "currency",
  //     currency: "USD",
  //   }).format(amount);
  // };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const getStatusBadge = (status: string, isLease: boolean = true) => {
    if (isLease) {
      return <StatusBadge status={status} />;
    } else {
      return <StatusBadge status={status} label={status.toUpperCase()} />;
    }
  };

  const filteredLeases = leases.filter((lease) => {
    const address = lease.propertyId.address;
    const addressString =
      typeof address === "string"
        ? address.toLowerCase()
        : address
          ? `${address.street || ""} ${address.city || ""} ${
              address.state || ""
            } ${address.zipCode || ""}`.toLowerCase()
          : "";

    const matchesSearch =
      lease.leaseNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      lease.propertyId.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      addressString.includes(searchTerm.toLowerCase());

    // "Upcoming" is not a stored status — no LeaseStatus value spells it — so
    // comparing it against lease.status matched nothing and the option was
    // dead. It means a tenancy that has not started yet, which is a date
    // question, not a status one.
    const matchesStatus =
      statusFilter === "all"
        ? true
        : statusFilter === "upcoming"
          ? new Date(lease.startDate) > new Date() &&
            lease.status !== LeaseStatus.TERMINATED &&
            lease.status !== LeaseStatus.EXPIRED
          : lease.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const sortedLeases = [...filteredLeases].sort((a, b) => {
    let aValue: any, bValue: any;

    switch (sortBy) {
      case "property":
        aValue = a.propertyId.name;
        bValue = b.propertyId.name;
        break;
      case "startDate":
        aValue = new Date(a.startDate);
        bValue = new Date(b.startDate);
        break;
      case "endDate":
        aValue = new Date(a.endDate);
        bValue = new Date(b.endDate);
        break;
      case "rent":
        aValue = a.terms.rentAmount;
        bValue = b.terms.rentAmount;
        break;
      default:
        aValue = a.status;
        bValue = b.status;
    }

    if (sortOrder === "asc") {
      return aValue > bValue ? 1 : -1;
    } else {
      return aValue < bValue ? 1 : -1;
    }
  });

  const filteredInvoices = invoices.filter((invoice) => {
    const matchesSearch =
      invoice.invoiceNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (invoice.unitNumber ?? "")
        .toLowerCase()
        .includes(searchTerm.toLowerCase()) ||
      (invoice.propertyId?.name ?? "")
        .toLowerCase()
        .includes(searchTerm.toLowerCase());

    const matchesStatus =
      statusFilter === "all" || invoice.status === statusFilter;

    const linkedLeaseId =
      typeof invoice.leaseId === "object"
        ? invoice.leaseId._id
        : invoice.leaseId;
    const matchesLease = !invoiceLeaseId || linkedLeaseId === invoiceLeaseId;

    return matchesSearch && matchesStatus && matchesLease;
  });

  if (loading) {
    return <LeaseManagementSkeleton />;
  }

  return (
    <div className={`space-y-6 ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Lease Management
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage your leases, invoices, and property documents
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchLeaseData}
            className="gap-2"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Leases</CardTitle>
            <Building2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{leases.length}</div>
            <p className="text-xs text-muted-foreground">
              {leases.filter((l) => l.isActive).length} active
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Monthly Rent</CardTitle>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {formatCurrency(
                leases
                  .filter((l) => l.isActive)
                  .reduce((sum, l) => sum + l.terms.rentAmount, 0)
              )}
            </div>
            <p className="text-xs text-muted-foreground">Active leases total</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">
              Outstanding Invoices
            </CardTitle>
            <FileText className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {
                invoices.filter((inv) =>
                  DUE_INVOICE_STATUSES.has(inv.status)
                ).length
              }
            </div>
            <p className="text-xs text-muted-foreground">
              {formatCurrency(
                invoices
                  .filter((inv) => DUE_INVOICE_STATUSES.has(inv.status))
                  .reduce((sum, inv) => sum + inv.balanceRemaining, 0)
              )}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Expiring Soon</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">
              {
                leases.filter(
                  (l) =>
                    l.daysUntilExpiration > 0 && l.daysUntilExpiration <= 90
                ).length
              }
            </div>
            <p className="text-xs text-muted-foreground">Next 90 days</p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === "invoices" && activeTab !== "invoices") {
            setInvoiceLeaseId(null);
          }
          setActiveTab(value);
        }}
        className="space-y-4"
      >
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="leases">My Leases</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
        </TabsList>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-4 items-center justify-between">
          <div className="flex flex-1 items-center space-x-2">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search properties..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-32">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="upcoming">Upcoming</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="terminated">Terminated</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center space-x-2">
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="w-32">
                <SelectValue placeholder="Sort by" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="property">Property</SelectItem>
                <SelectItem value="startDate">Start Date</SelectItem>
                <SelectItem value="endDate">End Date</SelectItem>
                <SelectItem value="rent">Rent Amount</SelectItem>
                <SelectItem value="status">Status</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSortOrder(sortOrder === "asc" ? "desc" : "asc")}
            >
              {sortOrder === "asc" ? "↑" : "↓"}
            </Button>
          </div>
        </div>

        <TabsContent value="leases" className="space-y-4">
          <LeaseTable leases={sortedLeases} onLeaseAction={handleLeaseAction} />
        </TabsContent>

        <TabsContent value="invoices" className="space-y-4">
          <InvoiceTable
            invoices={filteredInvoices}
            onInvoiceAction={handleInvoiceAction}
          />
        </TabsContent>

        <TabsContent value="documents" className="space-y-4">
          <DocumentManagement leases={leases} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// Loading skeleton component
function LeaseManagementSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Skeleton className="h-8 w-64 mb-2" />
          <Skeleton className="h-4 w-48" />
        </div>
        <Skeleton className="h-9 w-24" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[...Array(4)].map((_, i) => (
          <Card key={i}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-4" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-16 mb-1" />
              <Skeleton className="h-3 w-20" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-32" />
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
