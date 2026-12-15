"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarClock,
  Loader2,
  Mail,
  MailQuestionMark,
  Phone,
  Send,
  Trash2,
  User as UserIcon,
} from "lucide-react";

import { useAuthorization } from "@/hooks/useAuthorization";
import { refreshInquiryCounts } from "@/lib/sidebar-utils";
import { InquiryStatus } from "@/types";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import type { InquiryListItem, InquiryStaffRef } from "../types";

function staffLabel(
  author: InquiryStaffRef | string,
  fallback: string,
): string {
  if (typeof author === "string") return fallback;
  return (
    `${author.firstName ?? ""} ${author.lastName ?? ""}`.trim() ||
    author.email ||
    fallback
  );
}

export default function InquiryDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const { isAdmin } = useAuthorization();
  const { t, formatDate } = useLocalizationContext();

  const [inquiry, setInquiry] = useState<InquiryListItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchInquiry = useCallback(async () => {
    if (!id) return;
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/inquiries/${id}`);
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || t("inquiries.error.fetch"));
      }

      setInquiry(payload.data);
    } catch (fetchError) {
      setError(
        fetchError instanceof Error
          ? fetchError.message
          : t("inquiries.error.fetch"),
      );
    } finally {
      setIsLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void fetchInquiry();
  }, [fetchInquiry]);

  // Opening an inquiry is what marks it read — the badge counts what nobody
  // has looked at, so it clears here rather than on any explicit action.
  useEffect(() => {
    if (!inquiry || inquiry.readAt) return;

    void (async () => {
      try {
        const response = await fetch(`/api/inquiries/${inquiry.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            read: true,
            // Picking it up is what moves it out of the "new" queue.
            ...(inquiry.status === InquiryStatus.NEW
              ? { status: InquiryStatus.IN_PROGRESS }
              : {}),
          }),
        });
        const payload = await response.json().catch(() => null);
        // Re-running is harmless: the refreshed record carries readAt, which
        // is what this effect bails on.
        if (response.ok && payload?.success) {
          setInquiry(payload.data);
        }
        refreshInquiryCounts();
      } catch {
        // A failed read receipt is not worth interrupting the reader for.
      }
    })();
  }, [inquiry]);

  const updateInquiry = useCallback(
    async (body: Record<string, unknown>, successMessage: string) => {
      if (!inquiry) return;
      setIsUpdating(true);

      try {
        const response = await fetch(`/api/inquiries/${inquiry.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = await response.json().catch(() => null);

        if (!response.ok || !payload?.success) {
          throw new Error(payload?.error || t("inquiries.error.update"));
        }

        setInquiry(payload.data);
        toast.success(successMessage);
        refreshInquiryCounts();
      } catch (updateError) {
        toast.error(
          updateError instanceof Error
            ? updateError.message
            : t("inquiries.error.update"),
        );
      } finally {
        setIsUpdating(false);
      }
    },
    [inquiry, t],
  );

  const handleReply = useCallback(async () => {
    if (!inquiry || !replyText.trim()) return;
    setIsSending(true);

    try {
      const response = await fetch(`/api/inquiries/${inquiry.id}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: replyText.trim() }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || t("inquiries.error.reply"));
      }

      setInquiry(payload.data);
      setReplyText("");
      refreshInquiryCounts();

      // The reply is stored either way; only the email delivery can fail, and
      // staff need to know that so they can chase it another way.
      if (payload.data?.emailDelivered) {
        toast.success(t("inquiries.toast.replied"));
      } else {
        toast.warning(t("inquiries.toast.replyNotDelivered"));
      }
    } catch (replyError) {
      toast.error(
        replyError instanceof Error
          ? replyError.message
          : t("inquiries.error.reply"),
      );
    } finally {
      setIsSending(false);
    }
  }, [inquiry, replyText, t]);

  const handleDelete = useCallback(async () => {
    if (!inquiry) return;
    setIsDeleting(true);

    try {
      const response = await fetch(`/api/inquiries/${inquiry.id}`, {
        method: "DELETE",
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok || !payload?.success) {
        throw new Error(payload?.error || t("inquiries.error.delete"));
      }

      toast.success(t("inquiries.toast.deleted"));
      refreshInquiryCounts();
      router.push("/dashboard/inquiries");
    } catch (deleteError) {
      toast.error(
        deleteError instanceof Error
          ? deleteError.message
          : t("inquiries.error.delete"),
      );
      setIsDeleting(false);
    }
  }, [inquiry, router, t]);

  const statusOptions = useMemo(
    () =>
      Object.values(InquiryStatus).map((status) => ({
        value: status,
        label: t(`inquiries.status.${status}`),
      })),
    [t],
  );

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-96 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (error || !inquiry) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-4 py-16 text-center">
          <AlertTriangle className="h-10 w-10 text-destructive" />
          <p className="text-sm text-muted-foreground">
            {error || t("inquiries.error.fetch")}
          </p>
          <Button variant="outline" onClick={() => void fetchInquiry()}>
            {t("inquiries.actions.retry")}
          </Button>
        </CardContent>
      </Card>
    );
  }

  const senderName = `${inquiry.firstName} ${inquiry.lastName}`.trim();
  const receivedAt = new Date(inquiry.createdAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {senderName}
          </h1>
          <p className="text-sm text-muted-foreground">
            {inquiry.referenceNumber} · {t(`inquiries.topic.${inquiry.topic}`)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="border transition-colors hover:bg-blue-50 hover:text-blue-600"
            onClick={() => router.push("/dashboard/inquiries")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t("inquiries.actions.back")}
          </Button>
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setShowDelete(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {t("inquiries.actions.delete")}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <MailQuestionMark className="h-6 w-6" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <CardTitle className="text-xl">
                    {t("inquiries.detail.message")}
                  </CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      status={inquiry.status}
                      label={t(`inquiries.status.${inquiry.status}`)}
                    />
                    <span className="text-sm text-muted-foreground">
                      {formatDistanceToNow(receivedAt, { addSuffix: true })}
                    </span>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                {inquiry.message}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t("inquiries.detail.thread")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {inquiry.replies.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("inquiries.detail.noReplies")}
                </p>
              ) : (
                inquiry.replies.map((reply, index) => (
                  <div
                    key={reply._id ?? `${reply.createdAt}-${index}`}
                    className="rounded-lg border bg-muted/30 p-4"
                  >
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {staffLabel(
                          reply.userId,
                          t("inquiries.detail.staffFallback"),
                        )}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {format(new Date(reply.createdAt), "PPp")}
                      </span>
                      {!reply.emailDelivered && (
                        <StatusBadge
                          status="failed"
                          label={t("inquiries.detail.emailFailed")}
                        />
                      )}
                    </div>
                    <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                      {reply.message}
                    </p>
                  </div>
                ))
              )}

              <Separator />

              <div className="space-y-3">
                <Textarea
                  value={replyText}
                  onChange={(event) => setReplyText(event.target.value)}
                  rows={5}
                  maxLength={5000}
                  placeholder={t("inquiries.detail.replyPlaceholder")}
                  disabled={isSending}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">
                    {t("inquiries.detail.replyHint", {
                      values: { email: inquiry.email },
                    })}
                  </p>
                  <Button
                    onClick={() => void handleReply()}
                    disabled={isSending || !replyText.trim()}
                  >
                    {isSending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="mr-2 h-4 w-4" />
                    )}
                    {isSending
                      ? t("inquiries.actions.sending")
                      : t("inquiries.actions.send")}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t("inquiries.detail.contact")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-3">
                <UserIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {senderName}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t(`inquiries.topic.${inquiry.topic}`)}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Mail className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <a
                  href={`mailto:${inquiry.email}`}
                  className="min-w-0 break-all text-sm text-primary hover:underline"
                >
                  {inquiry.email}
                </a>
              </div>

              {inquiry.phone && (
                <div className="flex items-start gap-3">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <a
                    href={`tel:${inquiry.phone}`}
                    className="text-sm text-primary hover:underline"
                  >
                    {inquiry.phone}
                  </a>
                </div>
              )}

              {inquiry.propertyLabel && (
                <div className="flex items-start gap-3">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="text-sm text-muted-foreground">
                      {t("inquiries.detail.property")}
                    </p>
                    <p className="text-sm font-medium text-foreground">
                      {inquiry.propertyLabel}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-start gap-3">
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="text-sm text-muted-foreground">
                    {t("inquiries.detail.received")}
                  </p>
                  <p className="text-sm font-medium text-foreground">
                    {formatDate(receivedAt, {
                      year: "numeric",
                      month: "short",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t("inquiries.detail.statusTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Select
                value={inquiry.status}
                disabled={isUpdating}
                onValueChange={(value) =>
                  void updateInquiry(
                    { status: value },
                    t("inquiries.toast.updated"),
                  )
                }
              >
                <SelectTrigger className="h-10 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
        </div>
      </div>

      <AlertDialog open={showDelete} onOpenChange={setShowDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("inquiries.delete.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("inquiries.delete.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>
              {t("inquiries.actions.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
              disabled={isDeleting}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("inquiries.actions.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
