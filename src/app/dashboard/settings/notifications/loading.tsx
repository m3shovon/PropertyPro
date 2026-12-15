import { NotificationSettingsSkeleton } from "@/components/settings/settings-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a four-field card, then jump to
 * this page's much taller card stack — so it mirrors the page instead. The
 * header is static copy, so it is duplicated verbatim rather than greyed out:
 * the real page paints exactly this markup in every state.
 */
export default function NotificationSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Notification Settings
        </h1>
        <p className="text-sm text-muted-foreground">
          Control the emails the system sends tenants on its own — reminders,
          overdue notices and lease-expiry notices.
        </p>
      </div>
      <NotificationSettingsSkeleton />
    </div>
  );
}
