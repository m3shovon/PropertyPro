"use client";

import { HardDrive, Images } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/**
 * Shape-matched loading states for Settings › Storage & Media.
 *
 * The page settles into a tall, dense layout — a four-up provider grid, a
 * credential form and a media tile grid — so a centred spinner collapsed the
 * page to nothing and then snapped it back to full height. These mirror the
 * real markup instead, down to the grid columns and element heights, so the
 * only thing that changes when data lands is the content.
 */

/**
 * Icon + label, an `h-10` input, and optional hint lines — the credential field
 * stack every provider's form is built from.
 */
function FieldSkeleton({
  labelWidth = "w-28",
  hintLines = 0,
}: {
  labelWidth?: string;
  hintLines?: 0 | 1 | 2;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Skeleton className="h-3.5 w-3.5 rounded-sm" />
        <Skeleton className={cn("h-4", labelWidth)} />
      </div>
      <Skeleton className="h-10 w-full rounded-md" />
      {hintLines > 0 && <Skeleton className="h-3 w-full" />}
      {hintLines > 1 && <Skeleton className="h-3 w-2/3" />}
    </div>
  );
}

function CardHeaderSkeleton({
  titleWidth = "w-40",
  icon = false,
  descriptionLines = 2,
}: {
  titleWidth?: string;
  icon?: boolean;
  descriptionLines?: 1 | 2 | 3;
}) {
  return (
    <CardHeader>
      <div className="flex items-center gap-2">
        {icon && <Skeleton className="h-5 w-5 rounded-md" />}
        <Skeleton className={cn("h-5", titleWidth)} />
      </div>
      <div className="space-y-1.5">
        <Skeleton className="h-3.5 w-full max-w-lg" />
        {descriptionLines > 1 && <Skeleton className="h-3.5 w-full max-w-md" />}
        {descriptionLines > 2 && <Skeleton className="h-3.5 w-2/3 max-w-xs" />}
      </div>
    </CardHeader>
  );
}

/** One of the four selectable provider tiles: icon square, name, blurb. */
function ProviderCardSkeleton({ badge = false }: { badge?: boolean }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border p-4">
      <Skeleton className="h-9 w-9 rounded-md" />
      <div className="flex w-full items-center gap-1.5">
        <Skeleton className="h-4 w-24" />
        {/* The "Recommended" badge overrides the primitive's padding down to
            `py-0 text-[10px] leading-5`, so it sits at 22px, not the usual 26. */}
        {badge && <Skeleton className="h-5.5 w-24 rounded-lg" />}
      </div>
      <div className="w-full space-y-1.5">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-3/4" />
      </div>
    </div>
  );
}

/**
 * A setup-guide section's header row — icon + heading on the left, chevron
 * right. The same row whether the section below it is open or collapsed.
 */
function GuideRowSkeleton({
  titleWidth,
  className,
}: {
  titleWidth: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 px-6 py-4",
        className
      )}
    >
      <div className="flex h-5 items-center gap-2">
        <Skeleton className="h-4 w-4 rounded-md" />
        <Skeleton className={cn("h-4", titleWidth)} />
      </div>
      <Skeleton className="h-4 w-4 rounded-md" />
    </div>
  );
}

/** One numbered step: the badge, then a line or two of `text-xs` copy. */
function GuideStepSkeleton({
  lines = 1,
  lastWidth = "w-3/4",
}: {
  lines?: 1 | 2;
  lastWidth?: string;
}) {
  return (
    <div className="flex gap-3">
      <Skeleton className="h-5 w-5 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1 space-y-1.5">
        {lines > 1 && <Skeleton className="h-3 w-full" />}
        <Skeleton className={cn("h-3", lastWidth)} />
      </div>
    </div>
  );
}

/**
 * Mirrors `StorageSettingsForm` while its settings load. The field count
 * follows Cloudflare R2, the default provider the form opens on.
 */
export function StorageSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading storage settings"
    >
      {/* Active source banner */}
      <div className="rounded-lg bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-4 rounded-md" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-6 w-32 rounded-lg" />
          </div>
          <Skeleton className="h-4 w-28" />
        </div>
        <Skeleton className="mt-3 h-3 w-full max-w-2xl" />
        <Skeleton className="mt-1.5 h-3 w-2/3 max-w-md" />
      </div>

      {/* Provider selection — the four-up grid */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-40" descriptionLines={3} />
        {/* Same container query the real picker uses, not a viewport
            breakpoint — otherwise the tiles reflow from four-up to two-up the
            moment data lands on a mid-width window. */}
        <CardContent className="@container/providers">
          <div className="grid gap-3 @min-[560px]/providers:grid-cols-2 @min-[920px]/providers:grid-cols-4">
            <ProviderCardSkeleton badge />
            <ProviderCardSkeleton />
            <ProviderCardSkeleton />
            <ProviderCardSkeleton />
          </div>
        </CardContent>
      </Card>

      {/* Selected provider credentials */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-56" icon />
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldSkeleton labelWidth="w-24" hintLines={1} />
            <FieldSkeleton labelWidth="w-28" />
            <FieldSkeleton labelWidth="w-28" />
            <FieldSkeleton labelWidth="w-36" />
            <FieldSkeleton labelWidth="w-32" hintLines={2} />
          </div>
          <div className="flex justify-end">
            <Skeleton className="h-10 w-40 rounded-xl" />
          </div>
        </CardContent>
      </Card>

      {/* Setup guide. Its first section is `defaultOpen={!configured}`, so it
          renders expanded on any install without saved credentials — which is
          both the tallest this page ever gets and the install most likely to be
          sitting here while it loads. Nothing knows `configured` yet (the
          settings fetch is what we are waiting on), so the expanded shape is
          the one reserved; only the legacy section starts collapsed. Step count
          follows Cloudflare R2, as the fields above do. */}
      <Card className="gap-0 py-0">
        <div>
          <GuideRowSkeleton titleWidth="w-52" />
          <div className="space-y-3 px-6 pb-5">
            <div className="space-y-3">
              <GuideStepSkeleton lastWidth="w-4/5" />
              <GuideStepSkeleton lines={2} lastWidth="w-1/2" />
              <GuideStepSkeleton lastWidth="w-3/5" />
              <GuideStepSkeleton lines={2} lastWidth="w-2/5" />
              <GuideStepSkeleton lastWidth="w-1/3" />
            </div>

            {/* Caution — the amber block keeps its own tint while loading */}
            <div className="flex items-start gap-2 rounded-md bg-amber-500/10 p-2.5">
              <Skeleton className="mt-px h-3.5 w-3.5 shrink-0 rounded-sm" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>

            {/* Console link + the note that sits beside it */}
            <div className="flex flex-wrap items-center gap-3">
              <Skeleton className="h-8 w-56 rounded-lg" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          </div>
        </div>
        <GuideRowSkeleton titleWidth="w-40" className="border-t" />
      </Card>

      {/* Upload limits */}
      <Card>
        <CardHeaderSkeleton titleWidth="w-32" descriptionLines={1} />
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Save row */}
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-3.5 w-full max-w-xs" />
        <Skeleton className="h-10 w-32 shrink-0 rounded-xl" />
      </div>

      <span className="sr-only">Loading storage settings…</span>
    </div>
  );
}

/** One media tile: fixed-height preview, two text lines, split action bar. */
function MediaCardSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_6px_18px_rgba(15,23,42,0.025)] dark:shadow-none">
      <Skeleton className="h-36 w-full rounded-none border-0" />
      <div className="flex flex-1 flex-col gap-1 p-3">
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <div className="flex items-center border-t">
        <div className="flex flex-1 items-center justify-center py-2">
          <Skeleton className="h-4 w-20" />
        </div>
        <div className="h-6 w-px bg-border" />
        <div className="flex flex-1 items-center justify-center py-2">
          <Skeleton className="h-4 w-14" />
        </div>
      </div>
    </div>
  );
}

/**
 * Just the tile grid — what `MediaLibrary` swaps out, since its toolbar and
 * filters stay live while a page of results is fetched. Ten tiles rather than
 * the full page of 24: enough to fill the fold at every breakpoint without
 * inventing a scrollbar the results may not need.
 */
export function MediaGridSkeleton({
  tiles = 10,
  announce = true,
}: {
  tiles?: number;
  /**
   * Off when a parent skeleton already announces the panel this grid sits in,
   * so a screen reader hears one "loading", not one nested inside another.
   */
  announce?: boolean;
}) {
  return (
    <div
      role={announce ? "status" : undefined}
      aria-busy={announce ? "true" : undefined}
      aria-label={announce ? "Loading media library" : undefined}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: tiles }).map((_, i) => (
          <MediaCardSkeleton key={i} />
        ))}
      </div>
      {announce && <span className="sr-only">Loading media library…</span>}
    </div>
  );
}

/** Mirrors the whole of `MediaLibrary`, for the tab before it has mounted. */
export function MediaLibrarySkeleton() {
  return (
    <div
      className="space-y-4"
      role="status"
      aria-busy="true"
      aria-label="Loading media library"
    >
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <Skeleton className="h-4 w-full max-w-sm" />
          <div className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-6 w-32 rounded-lg" />
          </div>
        </div>
        <Skeleton className="h-10 w-36 rounded-xl" />
      </div>

      {/* Search + type filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Skeleton className="h-10 flex-1 rounded-md" />
        <div className="inline-flex items-center gap-1 rounded-md border p-1">
          <Skeleton className="h-6 w-12 rounded" />
          <Skeleton className="h-6 w-16 rounded" />
          <Skeleton className="h-6 w-16 rounded" />
          <Skeleton className="h-6 w-12 rounded" />
        </div>
      </div>

      <MediaGridSkeleton announce={false} />

      <span className="sr-only">Loading media library…</span>
    </div>
  );
}

/**
 * The tab shell with a skeleton body. The tabs themselves need no data, so they
 * stay real and usable — only the panel below them is a placeholder.
 */
export function StorageTabsSkeleton() {
  return (
    <Tabs defaultValue="storage" className="space-y-6">
      <TabsList>
        <TabsTrigger value="storage">
          <HardDrive className="mr-2 h-4 w-4" /> Storage
        </TabsTrigger>
        <TabsTrigger value="media">
          <Images className="mr-2 h-4 w-4" /> Media Library
        </TabsTrigger>
      </TabsList>

      <TabsContent value="storage" className="space-y-6">
        <StorageSettingsSkeleton />
      </TabsContent>

      <TabsContent value="media" className="space-y-6">
        <MediaLibrarySkeleton />
      </TabsContent>
    </Tabs>
  );
}

/**
 * Full-page fallback for the route-level `loading.tsx`. The header is the
 * page's own static copy rather than grey bars: it needs no data, so painting
 * it verbatim means the fallback hands over to the page without the title and
 * blurb re-flowing from placeholder to text.
 */
export function StoragePageSkeleton() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Storage &amp; Media
        </h1>
        <p className="text-sm text-muted-foreground">
          Choose where uploaded files are stored — Cloudflare R2, AWS S3,
          DigitalOcean Spaces or MinIO — and browse everything in your media
          library.
        </p>
      </div>
      <StorageTabsSkeleton />
    </div>
  );
}
