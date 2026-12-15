"use client";

/**
 * PropertyPro - Terminate Lease Dialog
 *
 * The one termination form used everywhere a lease can be ended — the leases
 * table, the lease card grid, and the lease detail page. Each of those used to
 * carry its own dialog with its own rules (the table had no date field at all),
 * which is exactly how the same lease could be terminable from one screen and
 * stuck on another.
 */

import { useEffect, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FormDatePicker } from "@/components/ui/date-picker";
import { LeaseStatus } from "@/types";
import { LeaseResponse, leaseService } from "@/lib/services/lease.service";
import { showSimpleError, showSimpleSuccess } from "@/lib/toast-notifications";

interface TerminateLeaseDialogProps {
  lease: LeaseResponse | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful termination with the updated lease. */
  onTerminated: (updated?: LeaseResponse) => void;
}

function toDateOnlyString(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function TerminateLeaseDialog({
  lease,
  open,
  onOpenChange,
  onTerminated,
}: TerminateLeaseDialogProps) {
  const [terminationDate, setTerminationDate] = useState<Date | undefined>(
    undefined
  );
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [isTerminating, setIsTerminating] = useState(false);
  // React state is asynchronous, so two clicks in the same frame both see
  // isTerminating=false and fire two requests — the second one then dies on
  // the server's "operation already in progress" guard. A ref closes that gap.
  const submitInFlight = useRef(false);

  // Fresh form each time the dialog opens; today is the right default for
  // almost every termination, and it is always changeable.
  useEffect(() => {
    if (open) {
      setTerminationDate(new Date());
      setReason("");
      setNotice("");
    }
  }, [open, lease?._id]);

  const handleTerminate = async () => {
    if (!lease || !terminationDate || submitInFlight.current) return;
    submitInFlight.current = true;
    try {
      setIsTerminating(true);
      const updated = await leaseService.terminateLease(lease._id, {
        terminationDate: toDateOnlyString(terminationDate),
        reason: reason.trim(),
        notice: notice.trim() || undefined,
        moveOutInspection: false,
      });
      // A future date on an active lease schedules the termination instead of
      // ending it now — say which one actually happened.
      if (updated?.status === LeaseStatus.ACTIVE) {
        showSimpleSuccess(
          "Termination Scheduled",
          `The lease will terminate on ${terminationDate.toLocaleDateString()}.`
        );
      } else {
        showSimpleSuccess(
          "Lease Terminated",
          "Lease terminated successfully. Financial records have been preserved."
        );
      }
      onOpenChange(false);
      onTerminated(updated);
    } catch (error) {
      showSimpleError(
        "Termination Failed",
        error instanceof Error ? error.message : "Failed to terminate lease"
      );
    } finally {
      submitInFlight.current = false;
      setIsTerminating(false);
    }
  };

  const propertyName = lease?.propertyId?.name ?? "this property";
  const tenantName = lease?.tenantId?.firstName
    ? `${lease.tenantId.firstName} ${lease.tenantId.lastName ?? ""}`.trim()
    : null;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isTerminating) return;
        onOpenChange(nextOpen);
      }}
    >
      <AlertDialogContent className="sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-orange-600" />
            Terminate Lease
          </AlertDialogTitle>
          <AlertDialogDescription>
            This will terminate the lease for{" "}
            <span className="font-medium">{propertyName}</span>
            {tenantName ? ` (${tenantName})` : ""}. The unit will be freed and
            future charges stop. All invoices and payment history are kept for
            your records. This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="termination-date">Termination Date</Label>
            <FormDatePicker
              id="termination-date"
              value={terminationDate}
              onChange={setTerminationDate}
              placeholder="Select termination date"
            />
            <p className="text-xs text-muted-foreground">
              Today or a past date ends the lease immediately; a future date
              schedules the termination.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="termination-reason">Reason for Termination</Label>
            <Textarea
              id="termination-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Enter the termination reason for the audit trail"
              maxLength={500}
              disabled={isTerminating}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="termination-notice">
              Additional Notice (optional)
            </Label>
            <Textarea
              id="termination-notice"
              value={notice}
              onChange={(event) => setNotice(event.target.value)}
              placeholder="Any additional notices or instructions..."
              maxLength={2000}
              disabled={isTerminating}
            />
          </div>
        </div>

        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel disabled={isTerminating}>Cancel</AlertDialogCancel>
          <Button
            className="bg-orange-600 hover:bg-orange-700 text-white"
            disabled={
              isTerminating || !terminationDate || reason.trim().length < 3
            }
            onClick={handleTerminate}
          >
            {isTerminating ? "Terminating..." : "Terminate Lease"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
