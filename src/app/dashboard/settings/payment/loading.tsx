import {
  PaymentReadinessBadgeSkeleton,
  PaymentSettingsSkeleton,
} from "@/components/settings/payment-skeleton";

/**
 * Route-level fallback while this page's chunk loads. Without it the generic
 * settings skeleton one level up would render a four-field card, then jump to
 * this page's much taller gateway stack — so it mirrors the page instead.
 */
export default function PaymentSettingsLoading() {
  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 pb-24 sm:p-6 sm:pb-28">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Payment Gateways
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Choose where credentials come from, verify each connection, and set
            the primary gateway used for online collection.
          </p>
        </div>
        <PaymentReadinessBadgeSkeleton />
      </div>
      <PaymentSettingsSkeleton />
    </div>
  );
}
