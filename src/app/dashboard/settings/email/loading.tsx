import { EmailSettingsSkeleton } from "@/components/settings/email-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a five-field card, then jump to
 * this page's taller card stack — so it mirrors the page instead. The header is
 * static text the page never waits on, so it is painted for real here and stays
 * put when the chunk lands.
 */
export default function EmailSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Email Configuration
        </h1>
        <p className="text-sm text-muted-foreground">
          Configure the SMTP server used to send all outgoing emails.
        </p>
      </div>
      <EmailSettingsSkeleton />
    </div>
  );
}
