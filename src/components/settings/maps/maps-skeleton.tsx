import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** One provider choice row: icon, title + badge, and the description line. */
function ProviderRowSkeleton({
  titleWidth = "w-28",
  badgeWidth,
  descriptionWidth = "max-w-lg",
}: {
  titleWidth?: string;
  badgeWidth?: string;
  descriptionWidth?: string;
}) {
  return (
    <div className="flex w-full items-start gap-3 rounded-lg border p-4">
      <Skeleton className="mt-0.5 h-5 w-5 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className={cn("h-4", titleWidth)} />
          {badgeWidth && (
            <Skeleton className={cn("h-6 rounded-lg", badgeWidth)} />
          )}
        </div>
        <Skeleton className={cn("h-3.5 w-full", descriptionWidth)} />
      </div>
    </div>
  );
}

/**
 * Shape-matched skeleton for the map provider form, rendered under the real
 * page header while the saved settings load. It mirrors the live-provider
 * strip, the three provider rows and the action bar so the page keeps its
 * height instead of jumping when the settings arrive.
 *
 * The Google API-key card is deliberately absent: it only exists for one of
 * the three choices, and which one is saved is unknowable until the fetch
 * resolves — drawing it would be wrong for most installs.
 */
export function MapsSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading map settings"
    >
      {/* Live-provider strip */}
      <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-md" />
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-4 w-14" />
          </div>
          <Skeleton className="h-6 w-28 rounded-lg" />
        </div>
      </div>

      {/* Map provider — three selectable rows */}
      <Card>
        <CardHeader>
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-3.5 w-full max-w-xl" />
        </CardHeader>
        <CardContent className="space-y-3">
          <ProviderRowSkeleton
            titleWidth="w-28"
            badgeWidth="w-16"
            descriptionWidth="max-w-md"
          />
          <ProviderRowSkeleton
            titleWidth="w-24"
            badgeWidth="w-24"
            descriptionWidth="max-w-xl"
          />
          <ProviderRowSkeleton titleWidth="w-16" descriptionWidth="max-w-lg" />
        </CardContent>
      </Card>

      {/* Action bar */}
      <div className="flex items-center justify-end gap-3">
        <Skeleton className="h-10 w-36 rounded-xl" />
      </div>

      <span className="sr-only">Loading map settings…</span>
    </div>
  );
}
