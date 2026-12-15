"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PropertyConfigurationForm } from "@/components/settings/properties/property-configuration-form";
import { PropertyConfigurationSkeleton } from "@/components/settings/properties/properties-skeleton";

export default function PropertyConfigurationSettingsPage() {
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin } = useAuthorization();

  // Admin-only guard (matches the email/payment/storage settings pages).
  useEffect(() => {
    if (status === "authenticated" && !isAdmin) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, isAdmin, router]);

  // The header needs no data, so it is painted immediately and kept identical
  // across both states — only the body below it swaps from skeleton to form.
  const header = (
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
  );

  // Session resolution and the admin redirect show the same skeleton the form
  // renders while it fetches, so a slow load never blanks the page or jumps as
  // one gate clears into the next.
  if (status === "loading" || (status === "authenticated" && !isAdmin)) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        {header}
        <PropertyConfigurationSkeleton />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {header}

      <PropertyConfigurationForm />
    </div>
  );
}
