/**
 * PropertyPro - Lease Status Badge Component
 * Display lease status with appropriate styling and icons
 */

"use client";

import { StatusBadge } from "@/components/ui/status-badge";
import {
  Edit,
  Clock,
  CheckCircle,
  AlertTriangle,
  XCircle,
  FileText,
} from "lucide-react";
import { LeaseStatus } from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import {
  getAllowedLeaseStatusTransitions,
  isLeaseDeletableStatus,
  isLeaseEditableStatus,
  isLeaseSignableStatus,
  isLeaseTerminableStatus,
} from "@/lib/leases/lifecycle-algorithms";

interface LeaseStatusBadgeProps {
  status: LeaseStatus;
  showIcon?: boolean;
  size?: "sm" | "default" | "lg";
  className?: string;
}

export function LeaseStatusBadge({
  status,
  showIcon = true,
  size = "default",
  className = "",
}: LeaseStatusBadgeProps) {
  const { t } = useLocalizationContext();
  const getStatusConfig = (status: LeaseStatus) => {
    switch (status) {
      case LeaseStatus.DRAFT:
        return {
          variant: "outline" as const,
          icon: Edit,
          labelKey: "leases.status.draft",
          className: "border-gray-300 text-gray-700 bg-gray-50",
        };
      case LeaseStatus.PENDING:
        return {
          variant: "default" as const,
          icon: Clock,
          labelKey: "leases.status.pending",
          className: "border-yellow-300 text-yellow-700 bg-yellow-50",
        };
      case LeaseStatus.PENDING_SIGNATURE:
        return {
          variant: "default" as const,
          icon: Clock,
          labelKey: "leases.status.pending_signature",
          className: "border-yellow-300 text-yellow-700 bg-yellow-50",
        };
      case LeaseStatus.ACTIVE:
        return {
          variant: "secondary" as const,
          icon: CheckCircle,
          labelKey: "leases.status.active",
          className: "border-green-300 text-green-700 bg-green-50",
        };
      case LeaseStatus.EXPIRED:
        return {
          variant: "destructive" as const,
          icon: AlertTriangle,
          labelKey: "leases.status.expired",
          className: "border-red-300 text-red-700 bg-red-50",
        };
      case LeaseStatus.TERMINATED:
        return {
          variant: "destructive" as const,
          icon: XCircle,
          labelKey: "leases.status.terminated",
          className: "border-red-300 text-red-700 bg-red-50",
        };
      default:
        return {
          variant: "outline" as const,
          icon: FileText,
          labelKey: null,
          className: "border-gray-300 text-gray-700 bg-gray-50",
        };
    }
  };

  const config = getStatusConfig(status);
  const label = config.labelKey
    ? t(config.labelKey)
    : status.replace(/_/g, " ");

  return (
    <StatusBadge
      status={status}
      label={label}
      showIcon={showIcon}
      size={size === "default" ? "md" : size}
      className={className}
    />
  );
}

// Utility function to get status color for other components
export function getLeaseStatusColor(status: LeaseStatus): string {
  switch (status) {
    case LeaseStatus.DRAFT:
      return "gray";
    case LeaseStatus.PENDING:
    case LeaseStatus.PENDING_SIGNATURE:
      return "yellow";
    case LeaseStatus.ACTIVE:
      return "green";
    case LeaseStatus.EXPIRED:
      return "red";
    case LeaseStatus.TERMINATED:
      return "red";
    default:
      return "gray";
  }
}

// Utility function to check if lease status allows editing. Delegates to the
// shared lifecycle rule so this badge, the action menus, and the API agree on
// what "editable" means instead of each keeping its own list.
export function canEditLease(status: LeaseStatus): boolean {
  return isLeaseEditableStatus(status);
}

// Utility function to check if lease status allows deletion
export function canDeleteLease(status: LeaseStatus): boolean {
  return isLeaseDeletableStatus(status);
}

// Ended leases are kept out of the working list by archiving, never by deleting
export function canArchiveLease(status: LeaseStatus): boolean {
  return (
    status === LeaseStatus.TERMINATED || status === LeaseStatus.EXPIRED
  );
}

// Utility function to check if lease can be signed
export function canSignLease(status: LeaseStatus): boolean {
  return isLeaseSignableStatus(status);
}

// Any lease that has not already ended can be terminated — active, expired,
// or still pending. Delegates to the shared lifecycle rule so every terminate
// menu and the API agree.
export function canTerminateLease(status: LeaseStatus): boolean {
  return isLeaseTerminableStatus(status);
}

// Utility function to check if lease can be renewed
export function canRenewLease(status: LeaseStatus): boolean {
  return status === LeaseStatus.ACTIVE || status === LeaseStatus.EXPIRED;
}

// Utility function to get next possible statuses
export function getNextPossibleStatuses(
  currentStatus: LeaseStatus
): LeaseStatus[] {
  return getAllowedLeaseStatusTransitions(currentStatus);
}

// Component for displaying lease status with additional context
interface LeaseStatusDisplayProps {
  status: LeaseStatus;
  signedDate?: string;
  startDate?: string;
  endDate?: string;
  showDetails?: boolean;
}

export function LeaseStatusDisplay({
  status,
  signedDate,
  startDate,
  endDate,
  showDetails = false,
}: LeaseStatusDisplayProps) {
  const getStatusMessage = () => {
    const now = new Date();
    const start = startDate ? new Date(startDate) : null;
    const end = endDate ? new Date(endDate) : null;

    switch (status) {
      case LeaseStatus.DRAFT:
        return "Lease is in draft mode and needs to be finalized";
      case LeaseStatus.PENDING:
        return "Lease is pending activation";
      case LeaseStatus.PENDING_SIGNATURE:
        return "Waiting for tenant signature";
      case LeaseStatus.ACTIVE:
        if (end && end < now) {
          return "Lease has expired but status not updated";
        }
        return signedDate
          ? `Active since ${new Date(signedDate).toLocaleDateString()}`
          : "Active lease";
      case LeaseStatus.EXPIRED:
        return end
          ? `Expired on ${end.toLocaleDateString()}`
          : "Lease has expired";
      case LeaseStatus.TERMINATED:
        return "Lease has been terminated";
      default:
        return "";
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <LeaseStatusBadge status={status} />
      {showDetails && (
        <p className="text-xs text-muted-foreground">{getStatusMessage()}</p>
      )}
    </div>
  );
}
