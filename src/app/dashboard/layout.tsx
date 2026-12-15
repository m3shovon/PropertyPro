"use client";

import { cn } from "@/lib/utils";
import { redirect, usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Sidebar } from "@/components/layout/sidebar";
import { UserMenu } from "@/components/layout/user-menu";
import { GlobalSearch } from "@/components/layout/global-search";
import { Menu, X, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useUserAvatar } from "@/components/providers/UserAvatarProvider";
import { useSettings } from "@/components/providers/SettingsProvider";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { NotificationBell } from "@/components/notifications/notification-bell";
import { PreferencesDrawer } from "@/components/layout/preferences/preferences-drawer";

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const { data: session, status } = useSession();
  const { avatarUrl } = useUserAvatar();
  const pathname = usePathname();

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // Sidebar collapse is a per-browser preference persisted (and synced
  // across tabs) by the SettingsProvider, like the other appearance prefs.
  const { settings, updateSettings } = useSettings();
  const isSidebarCollapsed = !!settings.sidebarCollapsed;

  // Close the mobile sidebar after navigating to a new page
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  // Add dashboard-layout class to html and body when this layout is mounted
  useEffect(() => {
    document.documentElement.classList.add("dashboard-layout");
    document.body.classList.add("dashboard-layout");

    // Cleanup when component unmounts
    return () => {
      document.documentElement.classList.remove("dashboard-layout");
      document.body.classList.remove("dashboard-layout");
    };
  }, []);

  if (status === "loading") {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (status === "unauthenticated") {
    // The proxy already catches the cookie-less case before the page loads;
    // reaching this branch means the cookie existed but the session behind it
    // is dead (expired overnight, revoked from another device). Carry path AND
    // query — long-lived tabs are exactly the ones sitting on filtered,
    // paginated deep links, and the proxy's callbackUrl keeps its query too.
    //
    // The query comes from `window.location` rather than `useSearchParams()`:
    // calling that hook here would opt every dashboard page out of prerendering
    // (Next bails the whole subtree to client-side rendering unless it sits
    // behind a Suspense boundary), and this branch only ever runs in a browser.
    if (typeof window !== "undefined") {
      redirect(
        `/auth/signin?callbackUrl=${encodeURIComponent(
          pathname + window.location.search
        )}`
      );
    }
    return null;
  }

  const user = session?.user;

  // The notifications feed (standalone route and the Updates tab that hosts it)
  // needs the compositing workarounds below.
  const isNotificationsFeedRoute =
    pathname.startsWith("/dashboard/updates") ||
    pathname.startsWith("/dashboard/notifications");

  return (
    <div
      className={cn(
        "flex h-screen overflow-hidden bg-background",
        isNotificationsFeedRoute && "notifications-route-stable",
      )}
    >
      {/* Mobile Sidebar Overlay */}
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar - Show on medium screens and above, or when mobile menu is open */}
      <div
        className={cn(
          "fixed md:relative inset-y-0 left-0 z-50 md:z-auto",
          "transition-transform duration-300 ease-in-out",
          "md:flex md:flex-col md:shrink-0",
          isMobileMenuOpen
            ? "translate-x-0"
            : "-translate-x-full md:translate-x-0",
        )}
      >
        <Sidebar isCollapsed={isSidebarCollapsed} />
      </div>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0 bg-card">
        {/* Solid application header: tonal contrast separates it from the page. */}
        <header className="flex h-16 items-center justify-between bg-card px-4 lg:px-6 shrink-0 relative z-10">
          {/* Mobile Menu Button & Search */}
          <div className="flex items-center gap-3 lg:gap-4">
            {/* Mobile Menu Button */}
            <Button
              variant="ghost"
              size="sm"
              className="md:hidden"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            >
              {isMobileMenuOpen ? (
                <X className="h-5 w-5" />
              ) : (
                <Menu className="h-5 w-5" />
              )}
            </Button>

            {/* Sidebar Collapse Toggle */}
            <Button
              variant="ghost"
              size="icon"
              className="hidden md:-ml-4 md:inline-flex h-10 w-10 rounded-lg border border-border/50 bg-transparent transition-colors hover:bg-transparent lg:-ml-6"
              onClick={() =>
                updateSettings({ sidebarCollapsed: !isSidebarCollapsed })
              }
              aria-label={
                isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
              }
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="size-5 text-muted-foreground" />
              ) : (
                <PanelLeftClose className="size-5 text-muted-foreground" />
              )}
            </Button>

            <GlobalSearch />
          </div>

          {/* Right Side */}
          <div className="flex items-center gap-2 lg:gap-4">
            {/* Notifications — render exactly one bell: each instance runs
                its own fetch + poll + SSE stream, so a hidden duplicate
                doubles every notifications request. */}
            <NotificationBell />

            {/* Preferences */}
            <PreferencesDrawer />
            
            {/* User Menu */}
            <UserMenu>
              <Button variant="ghost" className="relative h-8 w-8 rounded-full">
                <Avatar className="h-8 w-8">
                  <AvatarImage
                    src={avatarUrl || user?.avatar || ""}
                    alt={user?.firstName || ""}
                  />
                  <AvatarFallback>
                    {user?.firstName?.[0]}
                    {user?.lastName?.[0]}
                  </AvatarFallback>
                </Avatar>
              </Button>
            </UserMenu>
          </div>
        </header>

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6 xl:p-8 min-h-0 scrollbar-thin bg-background md:rounded-tl-lg">
          <div
            className={cn(
              "mx-auto w-full max-w-[1680px]",
              // A transform/opacity animation on the entire, tall notifications
              // feed creates one oversized composited layer. Chromium can drop
              // tiles from that layer at wide viewports, which makes sections
              // flash blank even though their DOM and layout are still intact.
              !isNotificationsFeedRoute && "animate-fade-in-up",
            )}
          >
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
