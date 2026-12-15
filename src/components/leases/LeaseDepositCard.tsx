"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ShieldCheck,
  DollarSign,
  RefreshCw,
  AlertTriangle,
  Plus,
} from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  SecurityDepositStatus,
  DeductionCategory,
  PaymentMethod,
} from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { toast } from "sonner";

interface Deduction {
  _id: string;
  category: string;
  description: string;
  amount: number;
  createdAt: string;
}

interface Deposit {
  _id: string;
  amount: number;
  collectedAmount?: number;
  status: SecurityDepositStatus;
  invoiceId?:
    | string
    | {
        _id: string;
        invoiceNumber: string;
        balanceRemaining: number;
      };
  collectedDate?: string;
  deductions: Deduction[];
  refundAmount?: number;
  refundDate?: string;
  refundMethod?: string;
  accountingSyncStatus?: "synced" | "reconciliation_required";
  accountingSyncError?: string;
  notes?: string;
}

interface LeaseDepositCardProps {
  leaseId: string;
  fallbackAmount: number;
}

export function LeaseDepositCard({
  leaseId,
  fallbackAmount,
}: LeaseDepositCardProps) {
  const { formatCurrency } = useLocalizationContext();
  const [deposit, setDeposit] = useState<Deposit | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showCollect, setShowCollect] = useState(false);
  const [showDeduction, setShowDeduction] = useState(false);
  const [showRefund, setShowRefund] = useState(false);

  const [deductionForm, setDeductionForm] = useState({
    category: DeductionCategory.DAMAGE as string,
    description: "",
    amount: "",
  });
  const [refundMethod, setRefundMethod] = useState("bank_transfer");
  const [refundNotes, setRefundNotes] = useState("");
  const [refundExternalReference, setRefundExternalReference] = useState("");
  const [refundConfirmed, setRefundConfirmed] = useState(false);
  const [collectionMethod, setCollectionMethod] = useState<PaymentMethod>(
    PaymentMethod.BANK_TRANSFER,
  );

  const fetchDeposit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/security-deposits?leaseId=${leaseId}`);
      const data = await res.json();
      if (data.success) {
        setDeposit(data.data.deposits?.[0] || null);
      }
    } catch {
      toast.error("Failed to load deposit");
    } finally {
      setLoading(false);
    }
  }, [leaseId]);

  useEffect(() => {
    fetchDeposit();
  }, [fetchDeposit]);

  const handleCreate = async () => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/security-deposits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success("Deposit record created");
        setShowCreate(false);
        fetchDeposit();
      } else {
        toast.error(data.error || "Failed to create deposit");
      }
    } catch {
      toast.error("An error occurred");
    } finally {
      setActionLoading(false);
    }
  };

  const handleAction = async (action: string, body: any) => {
    if (!deposit) return;
    setActionLoading(true);
    try {
      const res = await fetch(`/api/security-deposits/${deposit._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...body }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || "Action completed");
        setShowCollect(false);
        setShowDeduction(false);
        setShowRefund(false);
        fetchDeposit();
      } else {
        toast.error(data.error || "Action failed");
      }
    } catch {
      toast.error("An error occurred");
    } finally {
      setActionLoading(false);
    }
  };

  const getStatusBadge = (status: SecurityDepositStatus) => {
    const labels: Record<SecurityDepositStatus, string> = {
      [SecurityDepositStatus.PENDING]: "Pending",
      [SecurityDepositStatus.PARTIALLY_COLLECTED]: "Partially Collected",
      [SecurityDepositStatus.COLLECTED]: "Held",
      [SecurityDepositStatus.PARTIALLY_REFUNDED]: "Partial Refund",
      [SecurityDepositStatus.FULLY_REFUNDED]: "Refunded",
      [SecurityDepositStatus.FORFEITED]: "Forfeited",
    };

    return <StatusBadge status={status} label={labels[status]} />;
  };

  const totalDeductions =
    deposit?.deductions?.reduce((s, d) => s + d.amount, 0) || 0;
  const collectedAmount = deposit?.collectedAmount || 0;
  const refundAvailable = deposit
    ? Math.max(
        0,
        Math.round(
          (collectedAmount - totalDeductions - (deposit.refundAmount || 0)) *
            100,
        ) / 100,
      )
    : 0;
  const amountRemaining = deposit
    ? Math.max(0, Math.round((deposit.amount - collectedAmount) * 100) / 100)
    : 0;
  const accountingReady = Boolean(
    deposit?.invoiceId &&
    deposit.accountingSyncStatus !== "reconciliation_required",
  );
  const isExternalRefund =
    refundAvailable > 0 && refundMethod !== "original_method";

  const changeRefundDialog = (open: boolean) => {
    setShowRefund(open);
    if (!open) {
      setRefundMethod("bank_transfer");
      setRefundNotes("");
      setRefundExternalReference("");
      setRefundConfirmed(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" />
            Security Deposit
          </div>
          {deposit && getStatusBadge(deposit.status)}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading deposit…</p>
        ) : !deposit ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              No deposit record has been created for this lease yet.
            </p>
            <Button size="sm" onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Create Deposit Record
            </Button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-muted-foreground">Invoiced Deposit</p>
                <p className="font-semibold text-base">
                  {formatCurrency(deposit.amount)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Collected Cash</p>
                <p className="font-semibold text-base">
                  {formatCurrency(collectedAmount)}
                </p>
              </div>
              {deposit.collectedDate && (
                <div>
                  <p className="text-muted-foreground">Collected</p>
                  <p>{new Date(deposit.collectedDate).toLocaleDateString()}</p>
                </div>
              )}
              {totalDeductions > 0 && (
                <div>
                  <p className="text-muted-foreground">Total Deductions</p>
                  <p className="font-semibold text-red-600">
                    -{formatCurrency(totalDeductions)}
                  </p>
                </div>
              )}
              {deposit.refundAmount && deposit.refundAmount > 0 && (
                <div>
                  <p className="text-muted-foreground">Refunded</p>
                  <p className="font-semibold text-green-600">
                    {formatCurrency(deposit.refundAmount)}
                  </p>
                </div>
              )}
            </div>

            {!accountingReady && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                This legacy deposit is not fully linked to its canonical invoice
                ledger. Collection, deductions, and refunds are locked until it
                is reconciled.
              </div>
            )}

            {deposit.deductions.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Deductions
                </p>
                {deposit.deductions.map((d) => (
                  <div
                    key={d._id}
                    className="flex justify-between items-center p-2 rounded bg-muted text-sm"
                  >
                    <div>
                      <span className="font-medium capitalize">
                        {d.category.replace("_", " ")}
                      </span>
                      <span className="text-muted-foreground ml-2">
                        {d.description}
                      </span>
                    </div>
                    <span className="text-red-600 font-medium">
                      -{formatCurrency(d.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              {accountingReady &&
                [
                  SecurityDepositStatus.PENDING,
                  SecurityDepositStatus.PARTIALLY_COLLECTED,
                ].includes(deposit.status) && (
                  <Button size="sm" onClick={() => setShowCollect(true)}>
                    <DollarSign className="h-4 w-4 mr-2" />
                    Record Offline Collection
                  </Button>
                )}
              {accountingReady &&
                deposit.status === SecurityDepositStatus.COLLECTED && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDeductionForm({
                          category: DeductionCategory.DAMAGE,
                          description: "",
                          amount: "",
                        });
                        setShowDeduction(true);
                      }}
                    >
                      <AlertTriangle className="h-4 w-4 mr-2" />
                      Add Deduction
                    </Button>
                    <Button size="sm" onClick={() => changeRefundDialog(true)}>
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Record Refund
                    </Button>
                  </>
                )}
            </div>
          </>
        )}
      </CardContent>

      {/* Create Dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Security Deposit Record</DialogTitle>
            <DialogDescription>
              Link this lease&apos;s canonical security-deposit invoice to its
              liability tracker. The amount cannot be entered independently.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg bg-muted p-4">
            <p className="text-sm text-muted-foreground">
              Lease deposit charge
            </p>
            <p className="text-lg font-semibold">
              {formatCurrency(fallbackAmount)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              The server will use the invoice as the source of truth.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreate} disabled={actionLoading}>
              {actionLoading ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Collect Dialog */}
      <Dialog open={showCollect} onOpenChange={setShowCollect}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Offline Deposit Collection</DialogTitle>
            <DialogDescription>
              Confirm that {formatCurrency(amountRemaining)} has already been
              received outside PropertyPro and allocate it to the canonical
              deposit invoice.
            </DialogDescription>
          </DialogHeader>
          <div>
            <Label>Payment Method</Label>
            <Select
              value={collectionMethod}
              onValueChange={(value) =>
                setCollectionMethod(value as PaymentMethod)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={PaymentMethod.BANK_TRANSFER}>
                  Bank Transfer
                </SelectItem>
                <SelectItem value={PaymentMethod.ACH}>ACH</SelectItem>
                <SelectItem value={PaymentMethod.CHECK}>Check</SelectItem>
                <SelectItem value={PaymentMethod.CASH}>Cash</SelectItem>
                <SelectItem value={PaymentMethod.MONEY_ORDER}>
                  Money Order
                </SelectItem>
                <SelectItem value={PaymentMethod.OTHER}>Other</SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-2 text-xs text-muted-foreground">
              Use this for funds already received by cash, check, ACH, bank
              transfer, or another offline method. To collect through an online
              gateway, open the linked security-deposit invoice from the
              Payments tab. Saving creates a linked payment receipt in this
              lease&apos;s ledger.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCollect(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                handleAction("collect", { paymentMethod: collectionMethod })
              }
              disabled={actionLoading}
            >
              {actionLoading ? "Processing…" : "Save Offline Collection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deduction Dialog */}
      <Dialog open={showDeduction} onOpenChange={setShowDeduction}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Deduction</DialogTitle>
            <DialogDescription>
              Record a deduction against the security deposit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Category</Label>
              <Select
                value={deductionForm.category}
                onValueChange={(v) =>
                  setDeductionForm({ ...deductionForm, category: v })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="damage">Property Damage</SelectItem>
                  <SelectItem value="unpaid_rent">Unpaid Rent</SelectItem>
                  <SelectItem value="cleaning">Cleaning</SelectItem>
                  <SelectItem value="key_replacement">
                    Key Replacement
                  </SelectItem>
                  <SelectItem value="lease_break">Lease Break Fee</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Description</Label>
              <Textarea
                value={deductionForm.description}
                onChange={(e) =>
                  setDeductionForm({
                    ...deductionForm,
                    description: e.target.value,
                  })
                }
                placeholder="Describe the deduction…"
              />
            </div>
            <div>
              <Label>Amount</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={deductionForm.amount}
                onChange={(e) =>
                  setDeductionForm({
                    ...deductionForm,
                    amount: e.target.value,
                  })
                }
                placeholder="0.00"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDeduction(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                handleAction("add-deduction", {
                  category: deductionForm.category,
                  description: deductionForm.description,
                  amount: parseFloat(deductionForm.amount),
                })
              }
              disabled={
                actionLoading ||
                !deductionForm.description ||
                !deductionForm.amount
              }
            >
              {actionLoading ? "Adding…" : "Add Deduction"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund Dialog */}
      <Dialog open={showRefund} onOpenChange={changeRefundDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Security Deposit Refund</DialogTitle>
            <DialogDescription>
              Original-method returns are sent through a supported payment
              provider. Bank transfer and check require proof that the money was
              sent externally.
            </DialogDescription>
          </DialogHeader>
          {deposit && (
            <div className="space-y-4">
              <div className="rounded-lg bg-muted p-4 space-y-2">
                <div className="flex justify-between">
                  <span>Collected Cash</span>
                  <span className="font-medium">
                    {formatCurrency(collectedAmount)}
                  </span>
                </div>
                {deposit.deductions.map((d) => (
                  <div
                    key={d._id}
                    className="flex justify-between text-sm text-red-600"
                  >
                    <span>
                      {d.category.replace("_", " ")} — {d.description}
                    </span>
                    <span>-{formatCurrency(d.amount)}</span>
                  </div>
                ))}
                <div className="border-t pt-2 flex justify-between font-bold">
                  <span>Refund Amount</span>
                  <span className="text-green-600">
                    {formatCurrency(refundAvailable)}
                  </span>
                </div>
              </div>
              <div>
                <Label>Refund Method</Label>
                <Select value={refundMethod} onValueChange={setRefundMethod}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                    <SelectItem value="check">Check</SelectItem>
                    <SelectItem value="original_method">
                      Original Payment Method
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {isExternalRefund && (
                <div>
                  <Label htmlFor="refund-reference">Bank/Check Reference</Label>
                  <Input
                    id="refund-reference"
                    value={refundExternalReference}
                    onChange={(event) =>
                      setRefundExternalReference(event.target.value)
                    }
                    placeholder="Transaction or check number"
                  />
                </div>
              )}
              <div>
                <Label>Refund Reason</Label>
                <Textarea
                  value={refundNotes}
                  onChange={(e) => setRefundNotes(e.target.value)}
                  placeholder="Why this deposit is being settled…"
                />
              </div>
              {isExternalRefund && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={refundConfirmed}
                    onChange={(event) =>
                      setRefundConfirmed(event.target.checked)
                    }
                  />
                  <span>
                    I confirm that the external refund has already been sent.
                  </span>
                </label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => changeRefundDialog(false)}>
              Cancel
            </Button>
            <Button
              onClick={() =>
                handleAction("refund", {
                  refundMethod,
                  refundNotes,
                  externalReference: refundExternalReference,
                  confirmExternalRefund: refundConfirmed,
                })
              }
              disabled={
                actionLoading ||
                refundNotes.trim().length < 3 ||
                (isExternalRefund &&
                  (refundExternalReference.trim().length < 3 ||
                    !refundConfirmed))
              }
            >
              {actionLoading
                ? "Processing…"
                : refundAvailable > 0
                  ? "Process Refund"
                  : "Finalize Forfeiture"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
