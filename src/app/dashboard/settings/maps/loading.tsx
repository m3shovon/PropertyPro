import { MapsSettingsSkeleton } from "@/components/settings/maps/maps-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a four-field card, then jump to
 * this page's provider list — so it mirrors the page instead.
 *
 * The header is the page's own literal copy rather than skeleton bars: it needs
 * no data, so painting it here means it never flashes grey and never shifts
 * when the chunk arrives.
 */
export default function MapsSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Maps</h1>
        <p className="text-sm text-muted-foreground">
          Choose which provider renders the maps on your public listing pages
          and powers the address search when you add a property.
        </p>
      </div>
      <MapsSettingsSkeleton />
    </div>
  );
}
