"use client";

/**
 * PropertyPro - Communication History
 *
 * The record of what has actually been emailed to a tenant, scoped either to
 * the tenant or to a single invoice.
 *
 * This is deliberately a log rather than a summary: when a tenant says "I never
 * got the notice" or "you emailed me four times", the useful answer is the
 * individual messages with timestamps, whether each one was delivered, and
 * whether a person or the scheduler sent it.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Mail,
  RefreshCw,
  User,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface CommunicationRecord {
  id: string;
  kind: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  recipientEmail: string;
  recipientRole: string | null;
  subject: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  automatic: boolean;
  sentByEmail: string | null;
  slotIndex: number | null;
  sentAt: string | null;
  error: string | null;
  createdAt: string;
}

export interface CommunicationHistoryProps {
  /** Scope to everything sent to one tenant. */
  tenantId?: string;
  /** Scope to one invoice. Mutually usable with tenantId; at least one required. */
  invoiceId?: string;
  leaseId?: string;
  title?: string;
  description?: string;
  /** Rows to show before "Show more". */
  pageSize?: number;
  /** Render without the surrounding Card, for embedding in an existing one. */
  bare?: boolean;
}

const KIND_LABELS: Record<string, string> = {
  rent_reminder: "Rent reminder",
  overdue_notice: "Overdue notice",
  lease_expiry: "Lease expiry notice",
  invoice_delivery: "Invoice delivered",
  manual_invoice_email: "Invoice emailed",
};

const KIND_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  rent_reminder: Bell,
  overdue_notice: Clock,
  lease_expiry: CalendarClock,
  invoice_delivery: FileText,
  manual_invoice_email: Mail,
};

function StatusBadge({ record }: { record: CommunicationRecord }) {
  if (record.status === "sent") {
    return (
      <Badge variant="secondary" className="gap-1">
        <CheckCircle2 className="h-3 w-3" /> Sent
      </Badge>
    );
  }
  if (record.status === "failed") {
    return (
      <Badge variant="destructive" className="gap-1">
        <AlertTriangle className="h-3 w-3" /> Failed
      </Badge>
    );
  }
  // A row can sit in "pending" only while a send is in flight, or after a
  // process died mid-send — worth showing rather than hiding.
  return (
    <Badge variant="outline" className="gap-1">
      <Loader2 className="h-3 w-3" /> In progress
    </Badge>
  );
}

export function CommunicationHistory({
  tenantId,
  invoiceId,
  leaseId,
  title = "Communication history",
  description = "Emails this recipient has been sent by the system.",
  pageSize = 10,
  bare = false,
}: CommunicationHistoryProps) {
  const [records, setRecords] = useState<CommunicationRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(pageSize);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (nextLimit: number) => {
      const params = new URLSearchParams();
      if (invoiceId) params.set("invoiceId", invoiceId);
      else if (tenantId) params.set("tenantId", tenantId);
      else if (leaseId) params.set("leaseId", leaseId);
      else return;
      params.set("limit", String(nextLimit));

      try {
        setLoading(true);
        setError(null);
        const res = await fetch(`/api/communications?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error || "Failed to load communication history");
        }
        const data = json.data ?? json;
        setRecords(data.communications ?? []);
        setTotal(json.pagination?.total ?? data.communications?.length ?? 0);
      } catch (err: any) {
        setError(err?.message || "Failed to load communication history");
      } finally {
        setLoading(false);
      }
    },
    [tenantId, invoiceId, leaseId],
  );

  useEffect(() => {
    load(limit);
  }, [load, limit]);

  const body = (
    <>
      {loading && records.length === 0 ? (
        <div className="flex items-center justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => load(limit)}>
            <RefreshCw className="mr-2 h-3 w-3" /> Retry
          </Button>
        </div>
      ) : records.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No emails have been sent yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {records.map((record) => {
            const Icon = KIND_ICONS[record.kind] ?? Mail;
            const when = record.sentAt ?? record.createdAt;
            return (
              <li
                key={record.id}
                className="flex gap-3 rounded-lg border p-3 text-sm"
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {KIND_LABELS[record.kind] ?? record.kind}
                    </span>
                    <StatusBadge record={record} />
                    {record.invoiceNumber && (
                      <Badge variant="outline">{record.invoiceNumber}</Badge>
                    )}
                  </div>

                  {record.subject && (
                    <p className="truncate text-muted-foreground">
                      {record.subject}
                    </p>
                  )}

                  <p className="text-xs text-muted-foreground">
                    {new Date(when).toLocaleString()} · {record.recipientEmail}
                  </p>

                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    {record.automatic ? (
                      <>
                        <Clock className="h-3 w-3" /> Sent automatically
                        {record.slotIndex ? ` (notice #${record.slotIndex})` : ""}
                      </>
                    ) : (
                      <>
                        <User className="h-3 w-3" /> Sent manually
                        {record.sentByEmail ? ` by ${record.sentByEmail}` : ""}
                      </>
                    )}
                  </p>

                  {record.error && (
                    <p className="text-xs text-red-600">
                      {record.error}
                      {record.attempts > 1 ? ` (${record.attempts} attempts)` : ""}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {records.length > 0 && total > records.length && (
        <div className="mt-3 flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLimit((current) => current + pageSize)}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="mr-2 h-3 w-3 animate-spin" />
            ) : null}
            Show more ({total - records.length} remaining)
          </Button>
        </div>
      )}
    </>
  );

  if (bare) return body;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="h-5 w-5" /> {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}

export default CommunicationHistory;
