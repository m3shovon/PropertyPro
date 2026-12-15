import { BackupSettingsSkeleton } from "@/components/settings/backups-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a five-field card, then jump to
 * this page's much taller card stack — so it mirrors the page instead. The
 * header is static copy, so it is duplicated verbatim rather than greyed out:
 * the real page paints exactly this markup in every state.
 */
export default function BackupSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Backups</h1>
        <p className="text-sm text-muted-foreground">
          Download portable, restore-documented copies of your data or the
          complete PropertyPro deployment.
        </p>
      </div>
      <BackupSettingsSkeleton />
    </div>
  );
}
