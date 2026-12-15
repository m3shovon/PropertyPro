import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * The alert icon is absolutely positioned at `left-4` with the copy indented
 * past it by `pl-7`, and neither rule applies to a non-`svg` child — so the
 * skeleton lays the row out explicitly to land on the same text origin.
 */
function AlertSkeleton({
  className,
  titleWidth = "w-56",
  descriptionLines = 3,
}: {
  className?: string;
  titleWidth?: string;
  descriptionLines?: number;
}) {
  return (
    <Alert className={className}>
      <div className="flex gap-3">
        <Skeleton className="mt-0.5 h-4 w-4 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className={cn("h-4", titleWidth)} />
          <div className="space-y-1.5">
            {Array.from({ length: descriptionLines }).map((_, index) => (
              <Skeleton
                key={index}
                className={cn(
                  "h-3.5",
                  index === descriptionLines - 1 ? "w-2/3" : "w-full",
                )}
              />
            ))}
          </div>
        </div>
      </div>
    </Alert>
  );
}

/** One "what this includes" bullet: leading icon plus its wrapped text. */
function BulletSkeleton({
  width = "w-full",
  lines = 1,
}: {
  width?: string;
  lines?: 1 | 2;
}) {
  return (
    <li className="flex gap-2">
      <Skeleton className="mt-0.5 h-4 w-4 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <Skeleton className={cn("h-3.5", width)} />
        {lines > 1 && <Skeleton className="h-3.5 w-1/2" />}
      </div>
    </li>
  );
}

/** A download card: icon tile + badge header, three bullets, full-width CTA. */
function BackupCardSkeleton({
  titleWidth,
  badgeWidth,
  lastBulletLines = 1,
}: {
  titleWidth: string;
  badgeWidth: string;
  lastBulletLines?: 1 | 2;
}) {
  return (
    <Card className="flex flex-col">
      <CardHeader>
        <div className="mb-2 flex items-center justify-between gap-3">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <Skeleton className={cn("h-6 rounded-lg", badgeWidth)} />
        </div>
        <Skeleton className={cn("h-5", titleWidth)} />
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-full" />
          <Skeleton className="h-3.5 w-3/4" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-5">
        <ul className="space-y-2">
          <BulletSkeleton width="w-11/12" />
          <BulletSkeleton width="w-full" />
          <BulletSkeleton width="w-10/12" lines={lastBulletLines} />
        </ul>
        <Skeleton className="mt-auto h-10 w-full rounded-xl" />
      </CardContent>
    </Card>
  );
}

/**
 * Shape-matched skeleton for Settings › Backups, rendered under the real
 * (static) page header while the session and the backup_restore permission
 * resolve. It mirrors the warning alert, the two download cards and the
 * restore panel, so the page keeps its height instead of jumping once the
 * permission check clears.
 */
export function BackupSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading backup settings"
    >
      {/* Sensitive-export warning */}
      <AlertSkeleton
        className="border-amber-500/40 bg-amber-500/5"
        titleWidth="w-64"
      />

      {/* Database and full-application download cards */}
      <div className="grid gap-6 lg:grid-cols-2">
        <BackupCardSkeleton titleWidth="w-44" badgeWidth="w-28" />
        <BackupCardSkeleton
          titleWidth="w-56"
          badgeWidth="w-32"
          lastBulletLines={2}
        />
      </div>

      {/* Production-strategy note */}
      <AlertSkeleton titleWidth="w-60" />

      {/* Restore — danger zone */}
      <Card className="border-red-500/40">
        <CardHeader>
          <div className="mb-2 flex items-center justify-between gap-3">
            <Skeleton className="h-9 w-9 rounded-lg" />
            <Skeleton className="h-6 w-24 rounded-lg" />
          </div>
          <Skeleton className="h-5 w-40" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-full max-w-2xl" />
            <Skeleton className="h-3.5 w-3/4 max-w-xl" />
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          <AlertSkeleton titleWidth="w-72" descriptionLines={4} />

          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2">
              <Skeleton className="h-4 w-44" />
              <div className="flex min-h-28 flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5">
                <Skeleton className="mb-2 h-5 w-5 rounded-md" />
                <Skeleton className="h-4 w-48" />
                <Skeleton className="mt-1 h-3 w-56" />
              </div>
            </div>

            <div className="space-y-2">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-10 w-full rounded-md" />
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          </div>

          <Skeleton className="h-10 w-44 rounded-xl" />
        </CardContent>
      </Card>

      <span className="sr-only">Loading backup settings…</span>
    </div>
  );
}
