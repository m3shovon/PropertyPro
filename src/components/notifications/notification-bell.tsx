"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDistanceToNow } from "date-fns";
import {
  Bell,
  BellRing,
  Loader2,
  Check,
  CheckCheck,
  AlertTriangle,
  RotateCcw,
  ArrowRight,
  Inbox,
} from "lucide-react";
import { useSession } from "@/lib/auth-client";

import { useNotifications } from "@/hooks/useNotifications";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import type { NotificationItem } from "@/types/notifications";
import { cn } from "@/lib/utils";
import { useAuthorization } from "@/hooks/useAuthorization";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";

function getPriorityVariant(priority: NotificationItem["priority"]) {
  switch (priority) {
    case "critical":
      return "destructive" as const;
    case "high":
      return "warning" as const;
    case "medium":
      return "info" as const;
    case "low":
      return "secondary" as const;
    default:
      return "default" as const;
  }
}

function getPriorityLabel(priority: NotificationItem["priority"]) {
  switch (priority) {
    case "critical":
      return "Critical";
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
    default:
      return "Normal";
  }
}

function getPriorityIconStyles(priority: NotificationItem["priority"]) {
  switch (priority) {
    case "critical":
      return "bg-destructive/10 text-destructive";
    case "high":
      return "bg-warning/10 text-warning";
    case "medium":
      return "bg-info/10 text-info";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function NotificationBell() {
  const router = useRouter();
  const { status } = useSession();
  const { isAdmin, isManager, isTenant } = useAuthorization();
  const [open, setOpen] = useState(false);
  const isAuthorizedRole = isAdmin || isManager || isTenant;
  const canUseNotifications = status === "authenticated" && isAuthorizedRole;
  const isRoleRestricted = status === "authenticated" && !isAuthorizedRole;
  const {
    notifications,
    unreadCount,
    metrics,
    isLoading,
    error,
    markAsRead,
    markAllAsRead,
    refresh,
  } = useNotifications({
    limit: 12,
    includeRead: true,
    pollInterval: 60000,
    enabled: canUseNotifications,
  });
  const {
    status: pushStatus,
    busy: pushBusy,
    subscribe: subscribePush,
  } = usePushNotifications();

  const hasNotifications = notifications.length > 0;
  const showPushBanner =
    canUseNotifications &&
    (pushStatus === "default" || pushStatus === "granted-unsubscribed");

  const unreadIds = useMemo(
    () => notifications.filter((notification) => !notification.read).map((n) => n.id),
    [notifications]
  );

  const handleNotificationClick = useCallback(
    (notification: NotificationItem) => {
      if (!canUseNotifications) {
        return;
      }

      if (!notification.read) {
        void markAsRead([notification.id]);
      }

      if (notification.actionUrl) {
        router.push(notification.actionUrl);
        setOpen(false);
      }
    },
    [canUseNotifications, markAsRead, router]
  );

  const handleMarkAll = useCallback(() => {
    if (!canUseNotifications) {
      return;
    }

    if (unreadIds.length === 0) {
      return;
    }
    void markAllAsRead();
  }, [canUseNotifications, markAllAsRead, unreadIds.length]);

  const isButtonLoading =
    status === "loading" || (canUseNotifications && isLoading);
  const showRestrictedState = isRoleRestricted || error === "Notifications are unavailable for your role.";
  const notificationsLink = "/dashboard/updates?tab=notifications";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="relative"
          aria-label={
            canUseNotifications && unreadCount > 0
              ? `${unreadCount} unread notifications`
              : "Notifications"
          }
        >
          {isButtonLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bell className="h-4 w-4" />
          )}
          {canUseNotifications && unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-95 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl p-0 shadow-xl"
      >
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">Notifications</p>
              {canUseNotifications && unreadCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {showRestrictedState
                ? "Notifications are unavailable for your role."
                : unreadCount > 0
                  ? `${unreadCount} unread · ${metrics.highPriority} high priority`
                  : "You're all caught up"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => void refresh()}
              disabled={!canUseNotifications}
              title="Refresh"
              aria-label="Refresh notifications"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 rounded-full text-muted-foreground hover:text-foreground"
              onClick={handleMarkAll}
              disabled={!canUseNotifications || unreadIds.length === 0}
              title="Mark all as read"
              aria-label="Mark all notifications as read"
            >
              <CheckCheck className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {showPushBanner && (
          <div className="flex items-center gap-3 border-b bg-primary/5 px-4 py-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <BellRing className="h-4 w-4 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-foreground">
                Enable push notifications
              </p>
              <p className="text-[11px] text-muted-foreground">
                Get alerts even when the app is closed.
              </p>
            </div>
            <Button
              size="sm"
              className="h-7 shrink-0 rounded-full px-3 text-xs"
              onClick={() => void subscribePush()}
              disabled={pushBusy}
            >
              {pushBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                "Enable"
              )}
            </Button>
          </div>
        )}

        <div className="max-h-[min(420px,60vh)] overflow-y-auto overscroll-contain">
          {showRestrictedState ? (
            <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-muted-foreground">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-warning/10">
                <AlertTriangle className="h-6 w-6 text-warning" />
              </div>
              <p className="text-sm font-medium text-foreground">
                Notifications unavailable
              </p>
              <p className="text-xs">
                You do not have access to notifications in this account.
              </p>
            </div>
          ) : isButtonLoading && !hasNotifications ? (
            <div className="space-y-4 px-4 py-4">
              {[...Array(3)].map((_, index) => (
                <div key={index} className="flex items-start gap-3">
                  <Skeleton className="h-9 w-9 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-3 w-56" />
                  </div>
                </div>
              ))}
            </div>
          ) : hasNotifications ? (
            <div className="divide-y divide-border/60">
              {notifications.map((notification) => (
                <button
                  key={notification.id}
                  type="button"
                  className={cn(
                    "group relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors",
                    notification.read
                      ? "hover:bg-muted/60"
                      : "bg-primary/4 hover:bg-primary/8"
                  )}
                  onClick={() => handleNotificationClick(notification)}
                >
                  {!notification.read && (
                    <span
                      className="absolute left-1.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-primary"
                      aria-hidden
                    />
                  )}
                  <div
                    className={cn(
                      "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                      getPriorityIconStyles(notification.priority)
                    )}
                  >
                    {notification.priority === "critical" ||
                    notification.priority === "high" ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : (
                      <Bell className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3
                        className={cn(
                          "text-sm leading-snug",
                          notification.read
                            ? "font-medium text-foreground/90"
                            : "font-semibold text-foreground"
                        )}
                      >
                        {notification.title}
                      </h3>
                      <span className="shrink-0 whitespace-nowrap text-[11px] font-medium text-muted-foreground">
                        {formatDistanceToNow(new Date(notification.createdAt), {
                          addSuffix: true,
                        })}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground line-clamp-2">
                      {notification.message}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={getPriorityVariant(notification.priority)}
                        className="px-1.5 py-0 text-[10px]"
                      >
                        {getPriorityLabel(notification.priority)}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="px-1.5 py-0 text-[10px] capitalize"
                      >
                        {notification.type.replace(/_/g, " ")}
                      </Badge>
                      {!notification.read && (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-primary">
                          <Check className="h-3 w-3" />
                          New
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-muted-foreground">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Inbox className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium text-foreground">
                No notifications yet
              </p>
              <p className="text-xs">
                Notifications you receive will show up here for quick access.
              </p>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t bg-muted/30 px-4 py-2.5 text-xs">
          <Link
            href={notificationsLink}
            className={cn(
              "flex items-center gap-1 font-medium text-primary transition-colors hover:text-primary/80",
              !canUseNotifications && "pointer-events-none opacity-60"
            )}
            onClick={() => {
              if (!canUseNotifications) {
                return;
              }
              setOpen(false);
            }}
            aria-disabled={!canUseNotifications}
          >
            View all notifications
            <ArrowRight className="h-3 w-3" />
          </Link>
          <span className="text-muted-foreground">
            Updated
            {metrics.lastUpdated
              ? ` ${formatDistanceToNow(new Date(metrics.lastUpdated), {
                  addSuffix: true,
                })}`
              : " just now"}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default NotificationBell;
