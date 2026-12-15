import { PropertyConfigurationSkeleton } from "@/components/settings/properties/properties-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a four-field card, then jump to
 * this page's taller, two-column card stack — so it mirrors the page instead.
 * The header carries no data, so it is repeated verbatim from the page rather
 * than greyed out: nothing about it can change once the chunk arrives.
 */
export default function PropertyConfigurationSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Property Configuration
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure the property and unit types offered across the app, the
          amenity quick-pick catalog, and the defaults used when creating new
          units.
        </p>
      </div>
      <PropertyConfigurationSkeleton />
    </div>
  );
}
