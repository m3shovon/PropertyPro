"use client";

import { Suspense, useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bell, Megaphone } from "lucide-react";

import NotificationsView from "@/components/updates/notifications-view";
import AnnouncementsView from "@/components/updates/announcements-view";
import { cn } from "@/lib/utils";
import { useLocalizationContext } from "@/components/providers/LocalizationProvider";
import { useSidebarCounts } from "@/hooks/useSidebarCounts";

type UpdatesTab = "notifications" | "announcements";

function UpdatesPageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t } = useLocalizationContext();
  // The sidebar already polls; this instance just mirrors that cache and
  // refreshes on the same events, so the tabs never add a second poll loop.
  const { counts } = useSidebarCounts({ refreshInterval: 0 });

  const activeTab: UpdatesTab =
    (searchParams.get("tab") as UpdatesTab) === "announcements"
      ? "announcements"
      : "notifications";

  // Each tab owns its own filter/pagination params, so switching tabs starts
  // from a clean query instead of carrying the other tab's state along.
  const setTab = useCallback(
    (tab: UpdatesTab) => {
      const params = new URLSearchParams();
      params.set("tab", tab);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router],
  );

  const tabs = useMemo(
    () => [
      {
        value: "notifications" as const,
        label: t("dashboard.updates.tabs.notifications"),
        icon: Bell,
        count: counts.notifications,
      },
      {
        value: "announcements" as const,
        label: t("dashboard.updates.tabs.announcements"),
        icon: Megaphone,
        count: counts.announcements,
      },
    ],
    [counts.announcements, counts.notifications, t],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("dashboard.updates.header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("dashboard.updates.header.subtitle")}
          </p>
        </div>

        {/* Filled by whichever tab is mounted, so the header keeps one action row. */}
        <div id="updates-header-actions" className="flex flex-wrap gap-2" />
      </div>

      <div
        role="tablist"
        aria-label={t("dashboard.updates.header.title")}
        className="flex items-center gap-1 rounded-lg border bg-muted/40 p-1 w-fit"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setTab(tab.value)}
              className={cn(
                "inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-all",
                isActive
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
              {tab.count > 0 && (
                <span
                  className={cn(
                    "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold",
                    isActive
                      ? "bg-primary/10 text-primary"
                      : "bg-muted-foreground/10 text-muted-foreground",
                  )}
                >
                  {tab.count > 99 ? "99+" : tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === "notifications" ? (
        <NotificationsView />
      ) : (
        <AnnouncementsView />
      )}
    </div>
  );
}

export default function UpdatesPage() {
  return (
    <Suspense fallback={null}>
      <UpdatesPageContent />
    </Suspense>
  );
}
