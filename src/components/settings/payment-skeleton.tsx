import { Alert } from "@/components/ui/alert";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { PAYMENT_GATEWAYS } from "@/lib/payments/gateway-registry";
import { cn } from "@/lib/utils";

/**
 * Placeholder for the "N of M ready" header badge. The count needs the fetched
 * settings, so this is the one part of the otherwise static page header that
 * has to hold its own space while loading.
 */
export function PaymentReadinessBadgeSkeleton() {
  return <Skeleton className="h-8 w-32 shrink-0 rounded-lg" />;
}

/**
 * The readiness banner above the cards: icon, title line, one-line detail.
 * The alert indents its copy with `[&>svg~*]:pl-7` against an absolutely
 * positioned icon, and neither rule applies to a non-`svg` child — so the row
 * is laid out explicitly to land on the same text origin.
 */
function StatusAlertSkeleton() {
  return (
    <Alert>
      <div className="flex items-start gap-3">
        <Skeleton className="h-4 w-4 shrink-0 rounded-md" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-3.5 w-full max-w-lg" />
        </div>
      </div>
    </Alert>
  );
}

/** One credential-source tile: icon square, source name, detection line. */
function SourceTileSkeleton() {
  return (
    <div className="flex min-h-20 items-center gap-3 rounded-xl border p-3">
      <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-3 w-40" />
      </div>
    </div>
  );
}

/**
 * A gateway card in its default shape: source picker, then the environment
 * notice. A gateway already switched to database credentials renders a taller
 * field grid instead, which cannot be known before the fetch resolves.
 */
function GatewayCardSkeleton({ titleWidth }: { titleWidth: string }) {
  return (
    <Card className="overflow-hidden">
      <CardHeader className="gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <Skeleton className={cn("h-4", titleWidth)} />
            <Skeleton className="h-3.5 w-full max-w-md" />
          </div>
          <Skeleton className="h-6 w-28 shrink-0 rounded-full" />
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        <div className="space-y-2">
          <div className="space-y-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-full max-w-sm" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <SourceTileSkeleton />
            <SourceTileSkeleton />
          </div>
        </div>

        <Separator />

        <div className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Skeleton className="mt-0.5 h-4 w-4 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-52" />
              <Skeleton className="h-3 w-full max-w-lg" />
              <Skeleton className="h-3 w-2/3 max-w-sm" />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-3 w-full max-w-xs" />
          <Skeleton className="h-10 w-full shrink-0 rounded-xl sm:w-52" />
        </div>
      </CardContent>
    </Card>
  );
}

/** Gateway names are short and uneven, so the title bars read as names. */
const GATEWAY_TITLE_WIDTHS = ["w-20", "w-24", "w-28", "w-24"];

/**
 * Shape-matched skeleton for Settings › Payment, rendered under the real
 * (static) page header while the gateway settings load. It mirrors the actual
 * layout — readiness banner, primary-gateway card and one card per registered
 * gateway — so the page keeps its height instead of jumping when data arrives.
 */
export function PaymentSettingsSkeleton() {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-busy="true"
      aria-label="Loading payment gateway settings"
    >
      <StatusAlertSkeleton />

      {/* Primary gateway */}
      <Card>
        <CardHeader className="gap-1">
          <Skeleton className="h-5 w-36" />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-full max-w-lg" />
            <Skeleton className="h-3.5 w-2/3 max-w-sm" />
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Skeleton className="h-10 w-full rounded-md sm:w-80" />
          <div className="w-full space-y-1.5 sm:max-w-72">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3 sm:ml-auto" />
          </div>
        </CardContent>
      </Card>

      {/* Gateway connections */}
      <div className="space-y-3">
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-3.5 w-full max-w-2xl" />
          <Skeleton className="h-3.5 w-2/3 max-w-lg" />
        </div>

        {PAYMENT_GATEWAYS.map((gateway, index) => (
          <GatewayCardSkeleton
            key={gateway.id}
            titleWidth={
              GATEWAY_TITLE_WIDTHS[index % GATEWAY_TITLE_WIDTHS.length]
            }
          />
        ))}
      </div>

      <span className="sr-only">Loading payment gateway settings…</span>
    </div>
  );
}
