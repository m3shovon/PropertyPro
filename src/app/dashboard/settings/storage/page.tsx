"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { HardDrive, Images } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useAuthorization } from "@/hooks/useAuthorization";
import { StorageSettingsForm } from "@/components/settings/storage/storage-settings-form";
import { MediaLibrary } from "@/components/settings/storage/media-library";
import { StorageTabsSkeleton } from "@/components/settings/storage/storage-skeleton";

export default function StorageSettingsPage() {
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin } = useAuthorization();

  // Admin-only guard (matches the email/payment settings pages).
  useEffect(() => {
    if (status === "authenticated" && !isAdmin) {
      router.replace("/dashboard/settings/profile");
    }
  }, [status, isAdmin, router]);

  // Needs no data, so it is painted immediately and stays identical across both
  // states — only the tab body below it swaps from skeleton to the real panels.
  const header = (
    <div className="space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight">
        Storage &amp; Media
      </h1>
      <p className="text-sm text-muted-foreground">
        Choose where uploaded files are stored — Cloudflare R2, AWS S3,
        DigitalOcean Spaces or MinIO — and browse everything in your media
        library.
      </p>
    </div>
  );

  // Session resolution and the admin redirect share one skeleton, so a slow
  // load never blanks the page or jumps as one gate clears into the next.
  if (status === "loading" || (status === "authenticated" && !isAdmin)) {
    return (
      <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        {header}
        <StorageTabsSkeleton />
      </div>
    );
  }

  return (
    <div className="container mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      {header}

      <Tabs defaultValue="storage" className="space-y-6">
        <TabsList>
          <TabsTrigger value="storage">
            <HardDrive className="mr-2 h-4 w-4" /> Storage
          </TabsTrigger>
          <TabsTrigger value="media">
            <Images className="mr-2 h-4 w-4" /> Media Library
          </TabsTrigger>
        </TabsList>

        <TabsContent value="storage" className="space-y-6">
          <StorageSettingsForm />
        </TabsContent>

        <TabsContent value="media" className="space-y-6">
          <MediaLibrary />
        </TabsContent>
      </Tabs>
    </div>
  );
}
