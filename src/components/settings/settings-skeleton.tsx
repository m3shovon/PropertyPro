import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Inline content skeleton for settings pages. Rendered inside the settings
 * shell (below the real, static page header) while dynamic data loads — so the
 * page never blanks out behind a full-screen spinner.
 *
 * This carries the loading announcement rather than `SettingsPageSkeleton`
 * below, because it is also rendered on its own by the settings layout's
 * content area — announcing here covers both call sites with a single live
 * region, and leaves the page wrapper free of a second, nested one.
 */
export function SettingsFieldsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Card role="status" aria-busy="true" aria-label="Loading settings">
      <CardContent className="space-y-6 p-6">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-10 w-full max-w-md rounded-md" />
          </div>
        ))}
        {/*
          Action bar: the real footer is a right-aligned `flex gap-2` of two
          `size="sm"` buttons (`h-8 rounded-lg`) — an icon-only reset and a
          `min-w-[140px]` submit. Buttons are never `rounded-md`; that radius
          belongs to Input/SelectTrigger, which the field rows above use.
        */}
        <div className="flex justify-end gap-2">
          <Skeleton className="h-8 w-10 rounded-lg" />
          <Skeleton className="h-8 w-[140px] rounded-lg" />
        </div>
      </CardContent>
      <span className="sr-only">Loading settings…</span>
    </Card>
  );
}

/**
 * Full-page skeleton (header + content) used by route-level `loading.tsx`
 * fallbacks so navigation shows the settings layout shell, not a bare spinner.
 */
export function SettingsPageSkeleton({ rows }: { rows?: number }) {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-72" />
      </div>
      <SettingsFieldsSkeleton rows={rows} />
    </div>
  );
}

/** A bordered toggle row: label, optional help text, and the switch itself. */
function SwitchRowSkeleton({ hintLines = 1 }: { hintLines?: 0 | 1 | 2 }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-40" />
        {hintLines > 0 && <Skeleton className="h-3 w-full max-w-md" />}
        {hintLines > 1 && <Skeleton className="h-3 w-2/3 max-w-xs" />}
      </div>
      <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
    </div>
  );
}

/** Label + `h-10` input + optional help text, matching the real field stack. */
function FieldSkeleton({
  labelWidth = "w-32",
  hint = true,
}: {
  labelWidth?: string;
  hint?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Skeleton className={cn("h-4", labelWidth)} />
      <Skeleton className="h-10 w-full rounded-md" />
      {hint && <Skeleton className="h-3 w-2/3" />}
    </div>
  );
}

function CardHeaderSkeleton({
  titleWidth = "w-48",
  descriptionLines = 2,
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
 * Shape-matched skeleton for Settings › Notifications, rendered under the real
 * (static) page header while the policy loads. It mirrors the actual card
 * stack — toggle rows, day-list inputs and the numeric grids — so the page
 * keeps its height and settles in place instead of jumping when data arrives.
 */
export function NotificationSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading notification settings"
    >
      {/* Recent activity strip */}
      <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-md" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-6 w-20 rounded-lg" />
          </div>
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="mt-3 h-3 w-full max-w-xl" />
      </div>

      {/* Automation — four master toggles */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-36" />
        <CardContent className="space-y-4">
          <SwitchRowSkeleton />
          <SwitchRowSkeleton hintLines={2} />
          <SwitchRowSkeleton hintLines={2} />
          <SwitchRowSkeleton hintLines={2} />
        </CardContent>
      </Card>

      {/* Rent reminders */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-56" />
        <CardContent className="space-y-4">
          <SwitchRowSkeleton hintLines={0} />
          <FieldSkeleton labelWidth="w-44" />
        </CardContent>
      </Card>

      {/* Overdue notices — three-up escalation grid */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-40" />
        <CardContent className="space-y-4">
          <SwitchRowSkeleton hintLines={0} />
          <div className="grid gap-4 sm:grid-cols-3">
            <FieldSkeleton labelWidth="w-28" />
            <FieldSkeleton labelWidth="w-28" />
            <FieldSkeleton labelWidth="w-20" />
          </div>
          <Separator />
          <FieldSkeleton labelWidth="w-52" />
        </CardContent>
      </Card>

      {/* Lease expiry */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-52" />
        <CardContent className="space-y-4">
          <SwitchRowSkeleton hintLines={0} />
          <FieldSkeleton labelWidth="w-36" hint={false} />
          <SwitchRowSkeleton hintLines={2} />
        </CardContent>
      </Card>

      {/* Delivery window & limits */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-60" />
        <CardContent className="space-y-4">
          <SwitchRowSkeleton hintLines={2} />
          <div className="grid gap-4 sm:grid-cols-3">
            <FieldSkeleton labelWidth="w-24" hint={false} />
            <FieldSkeleton labelWidth="w-24" hint={false} />
            <FieldSkeleton labelWidth="w-36" hint={false} />
          </div>
          <Separator />
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldSkeleton labelWidth="w-48" />
            <FieldSkeleton labelWidth="w-48" />
          </div>
        </CardContent>
      </Card>

      {/* Action bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        <Skeleton className="h-10 w-full rounded-xl sm:w-40" />
        <Skeleton className="h-10 w-full rounded-xl sm:w-36" />
      </div>

      <span className="sr-only">Loading notification settings…</span>
    </div>
  );
}
