"use client";

import { useEffect, useState } from "react";
import { X, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { leaseService } from "@/lib/services/lease.service";

export interface InvoiceScopeChipProps {
  leaseId?: string;
  propertyId?: string;
  tenantId?: string;
  /** Names derived from already-loaded invoice rows, used when available */
  fallbackPropertyName?: string;
  fallbackTenantName?: string;
  onClear: () => void;
}

/**
 * Shows which lease/property/tenant the invoice list is currently scoped to
 * (deep links like /dashboard/leases/invoices?leaseId=…). Without this the
 * filter is invisible and an empty list looks like "no invoices exist at all".
 */
export default function InvoiceScopeChip({
  leaseId,
  propertyId,
  tenantId,
  fallbackPropertyName,
  fallbackTenantName,
  onClear,
}: InvoiceScopeChipProps) {
  const [leaseLabel, setLeaseLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!leaseId) {
      setLeaseLabel(null);
      return;
    }
    let cancelled = false;
    leaseService
      .getLeaseById(leaseId)
      .then((lease) => {
        if (cancelled || !lease) return;
        const propertyName = lease.propertyId?.name || "";
        const tenantName = [
          lease.tenantId?.firstName,
          lease.tenantId?.lastName,
        ]
          .filter(Boolean)
          .join(" ");
        const label = [propertyName, tenantName].filter(Boolean).join(" — ");
        setLeaseLabel(label || null);
      })
      .catch(() => {
        // Chip still renders with a generic label if the lease fetch fails.
      });
    return () => {
      cancelled = true;
    };
  }, [leaseId]);

  let label: string;
  if (leaseId) {
    label = leaseLabel ? `Lease: ${leaseLabel}` : "Filtered by lease";
  } else if (propertyId) {
    label = fallbackPropertyName
      ? `Property: ${fallbackPropertyName}`
      : "Filtered by property";
  } else if (tenantId) {
    label = fallbackTenantName
      ? `Tenant: ${fallbackTenantName}`
      : "Filtered by tenant";
  } else {
    return null;
  }

  return (
    <div className="inline-flex items-center gap-2 rounded-md border bg-muted/40 py-1 pl-3 pr-1 text-sm">
      <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="font-medium">{label}</span>
      <Button
        variant="ghost"
        size="sm"
        className="h-6 px-1.5 text-muted-foreground hover:text-foreground"
        onClick={onClear}
      >
        <X className="mr-1 h-3.5 w-3.5" />
        Clear filter
      </Button>
    </div>
  );
}
