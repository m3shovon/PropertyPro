"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { SettingsPageSkeleton } from "@/components/settings/settings-skeleton";

export default function SettingsPage() {
  const router = useRouter();

  useEffect(() => {
    // Redirect to profile settings by default
    router.replace("/dashboard/settings/profile");
  }, [router]);

  return <SettingsPageSkeleton rows={6} />;
}
