import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** A bordered toggle row: label, optional help text, and the switch itself. */
function SwitchRowSkeleton({ hintLines = 1 }: { hintLines?: 0 | 1 | 2 }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
      <div className="min-w-0 flex-1 space-y-0.5">
        <Skeleton className="h-4 w-52" />
        {hintLines > 0 && <Skeleton className="h-3.5 w-full max-w-md" />}
        {hintLines > 1 && <Skeleton className="h-3.5 w-2/3 max-w-xs" />}
      </div>
      <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
    </div>
  );
}

/** Label + `h-10` input (or select trigger) + optional help text. */
function FieldSkeleton({
  labelWidth = "w-32",
  hint = false,
  className,
}: {
  labelWidth?: string;
  hint?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <Skeleton className={cn("h-4", labelWidth)} />
      <Skeleton className="h-10 w-full rounded-md" />
      {hint && <Skeleton className="h-3 w-2/3" />}
    </div>
  );
}

function CardHeaderSkeleton({
  titleWidth = "w-48",
  descriptionLines = 1,
}: {
  titleWidth?: string;
  descriptionLines?: 1 | 2;
}) {
  return (
    <CardHeader>
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-5 rounded-md" />
        <Skeleton className={cn("h-5", titleWidth)} />
      </div>
      <div className="space-y-1.5">
        <Skeleton className="h-3.5 w-full max-w-lg" />
        {descriptionLines > 1 && <Skeleton className="h-3.5 w-2/3 max-w-sm" />}
      </div>
    </CardHeader>
  );
}

/**
 * Shape-matched skeleton for Settings › Email, rendered under the real (static)
 * page header while the SMTP settings load. It mirrors the actual layout — the
 * active-source strip, the host/port and name/email grids, and the test-email
 * row — so the page keeps its height instead of jumping when data arrives.
 */
export function EmailSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading email settings"
    >
      {/* Active source strip */}
      <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-md" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-6 w-40 rounded-lg" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-md" />
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        <Skeleton className="mt-2 h-3 w-full max-w-xl" />
      </div>

      {/* SMTP server */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-32" />
        <CardContent className="space-y-6">
          <SwitchRowSkeleton />

          <div className="grid gap-4 sm:grid-cols-3">
            <FieldSkeleton labelWidth="w-24" className="sm:col-span-2" />
            <FieldSkeleton labelWidth="w-12" />
          </div>

          <FieldSkeleton labelWidth="w-24" />

          <div className="grid gap-4 sm:grid-cols-2">
            <FieldSkeleton labelWidth="w-32" />
            {/* A saved password shows a "leave blank" hint, so it is reserved. */}
            <FieldSkeleton labelWidth="w-32" hint />
          </div>

          <Separator />

          <div className="grid gap-4 sm:grid-cols-2">
            <FieldSkeleton labelWidth="w-24" />
            <FieldSkeleton labelWidth="w-24" />
          </div>

          <FieldSkeleton labelWidth="w-44" hint />

          <div className="flex justify-end">
            <Skeleton className="h-10 w-32 rounded-xl" />
          </div>
        </CardContent>
      </Card>

      {/* Test email */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-40" />
        <CardContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
            <Skeleton className="h-10 w-full rounded-xl sm:w-28" />
          </div>
        </CardContent>
      </Card>

      <span className="sr-only">Loading email settings…</span>
    </div>
  );
}
