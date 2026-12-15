"use client";

import { useEffect } from "react";
import { SettingsLayout } from "@/components/settings/settings-layout";
import { SettingsPageSkeleton } from "@/components/settings/settings-skeleton";
import { DisplaySettings } from "@/components/settings/display-settings";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { useSession } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import { useAuthorization } from "@/hooks/useAuthorization";

export default function BrandingSettingsPage() {
  const { t } = useLocalizationContext();
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin, isLoading: authzLoading } = useAuthorization();

  // Branding is a global, admin-only setting. Send every non-admin
  // (managers and tenants) to their personal profile instead.
  useEffect(() => {
    if (status === "authenticated" && !authzLoading && !isAdmin) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, authzLoading, isAdmin, router]);

  if (status === "loading" || authzLoading || !isAdmin) {
    return <SettingsPageSkeleton rows={4} />;
  }

  return (
    <SettingsLayout
      title={t("settings.display.pageTitle")}
      description={t("settings.display.pageDescription")}
      section="display"
    >
      {({ userSettings, onUpdate, onAlert }) => (
        <DisplaySettings
          settings={userSettings?.display}
          onUpdate={onUpdate}
          onAlert={onAlert}
        />
      )}
    </SettingsLayout>
  );
}
