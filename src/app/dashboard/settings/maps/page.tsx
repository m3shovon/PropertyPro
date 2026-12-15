"use client";

/**
 * PropertyPro - Settings -> Maps
 *
 * One of two entry points to the same form; the other is the public site
 * module's settings screen. Maps are not public-site-only config — the same
 * provider drives the address search in the property form — so an admin must
 * be able to find it from either module.
 */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { useAuthorization } from "@/hooks/useAuthorization";
import { MapsSettingsForm } from "@/components/settings/maps/maps-settings-form";
import { MapsSettingsSkeleton } from "@/components/settings/maps/maps-skeleton";

export default function MapsSettingsPage() {
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin } = useAuthorization();

  // Admin-only guard (matches the storage/email/payment settings pages).
  useEffect(() => {
    if (status === "authenticated" && !isAdmin) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, isAdmin, router]);

  // The header needs no data, so it is painted immediately and kept identical
  // across both states — only the body below it swaps from skeleton to form.
  const header = (
    <div className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight">Maps</h1>
      <p className="text-sm text-muted-foreground">
        Choose which provider renders the maps on your public listing pages and
        powers the address search when you add a property.
      </p>
    </div>
  );

  // Session resolution and the admin redirect show the same skeleton the form
  // shows while it fetches, so the page settles in one place instead of
  // jumping as one gate clears into the next.
  if (status === "loading" || (status === "authenticated" && !isAdmin)) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        {header}
        <MapsSettingsSkeleton />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {header}

      <MapsSettingsForm />
    </div>
  );
}
