"use client";

import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import SimplifiedLeaseCreation from "@/components/lease/SimplifiedLeaseCreation";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";

/**
 * Split out because `useSearchParams` opts the subtree into client-side
 * rendering, and Next refuses to build a page that reads it without a Suspense
 * boundary above.
 */
function NewLeaseForm() {
  const searchParams = useSearchParams();
  // Set when staff arrive from an approved application. The form fills itself
  // from that application and carries the id through on save, so the lease and
  // the application end up linked exactly as an auto-drafted one is.
  const applicationId = searchParams.get("applicationId") ?? undefined;

  return <SimplifiedLeaseCreation applicationId={applicationId} />;
}

export default function NewLeasePage() {
  const router = useRouter();
  const { t } = useLocalizationContext();

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("leases.new.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("leases.new.header.subtitle")}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => router.back()}
          className="flex items-center gap-2"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("leases.new.header.backButton")}
        </Button>
      </div>

      {/* Simplified Lease Creation Form */}
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <NewLeaseForm />
      </Suspense>
    </div>
  );
}
