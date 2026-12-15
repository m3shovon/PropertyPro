"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { refreshNotificationCounts } from "@/lib/sidebar-utils";

import type {
  NotificationCategory,
  NotificationItem,
  NotificationMetrics,
  NotificationPagination,
  NotificationResponsePayload,
  NotificationStatusFilter,
} from "@/types/notifications";

interface UseNotificationsOptions {
  limit?: number;
  page?: number;
  pollInterval?: number;
  includeRead?: boolean;
  status?: NotificationStatusFilter;
  category?: NotificationCategory;
  priority?: NotificationItem["priority"] | "all";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  enabled?: boolean;
}

interface NotificationState {
  notifications: NotificationItem[];
  unreadCount: number;
  totalCount: number;
  metrics: NotificationMetrics;
  pagination: NotificationPagination;
}

const defaultPagination: NotificationPagination = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 1,
  hasNext: false,
  hasPrev: false,
};

const defaultState: NotificationState = {
  notifications: [],
  unreadCount: 0,
  totalCount: 0,
  metrics: {
    highPriority: 0,
    lastUpdated: null,
  },
  pagination: defaultPagination,
};

// One EventSource shared by every useNotifications instance (bell + page).
// Browsers cap concurrent connections per origin (6 on HTTP/1.1), so a stream
// per hook instance starves the pool and stalls unrelated requests in dev.
type StreamListener = () => void;
const streamListeners = new Set<StreamListener>();
let sharedStream: EventSource | null = null;
let streamRetryTimer: ReturnType<typeof setTimeout> | null = null;

function openSharedStream() {
  if (
    sharedStream ||
    typeof window === "undefined" ||
    typeof EventSource === "undefined"
  ) {
    return;
  }

  const es = new EventSource("/api/notifications/stream");
  sharedStream = es;

  es.onmessage = (evt) => {
    if (!evt.data) return;
    try {
      const parsed = JSON.parse(evt.data);
      if (parsed?.type === "notification.created") {
        streamListeners.forEach((listener) => listener());
        refreshNotificationCounts();
      }
    } catch {
      // ignore malformed payloads
    }
  };

  es.onerror = () => {
    es.close();
    if (sharedStream === es) {
      sharedStream = null;
    }
    if (streamListeners.size > 0 && !streamRetryTimer) {
      streamRetryTimer = setTimeout(() => {
        streamRetryTimer = null;
        if (streamListeners.size > 0) openSharedStream();
      }, 3000);
    }
  };
}

function subscribeToNotificationStream(listener: StreamListener): () => void {
  streamListeners.add(listener);
  openSharedStream();

  return () => {
    streamListeners.delete(listener);
    if (streamListeners.size === 0) {
      if (streamRetryTimer) {
        clearTimeout(streamRetryTimer);
        streamRetryTimer = null;
      }
      sharedStream?.close();
      sharedStream = null;
    }
  };
}

export function useNotifications(options: UseNotificationsOptions = {}) {
  const {
    limit = 10,
    page = 1,
    pollInterval = 60000,
    includeRead = true,
    status = "all",
    category = "all",
    priority = "all",
    search,
    dateFrom,
    dateTo,
    enabled = true,
  } = options;

  const [state, setState] = useState<NotificationState>(defaultState);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const requestSeqRef = useRef(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fetchRef = useRef<((silent?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      requestSeqRef.current += 1;
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, []);

  const queryString = useMemo(() => {
    const params = new URLSearchParams();
    params.set("page", page.toString());
    params.set("limit", limit.toString());
    params.set("includeRead", includeRead ? "true" : "false");
    if (status && status !== "all") {
      params.set("status", status);
    }
    if (category && category !== "all") {
      params.set("category", category);
    }
    if (priority && priority !== "all") {
      params.set("priority", priority);
    }
    if (search?.trim()) {
      params.set("search", search.trim());
    }
    if (dateFrom) {
      params.set("dateFrom", dateFrom);
    }
    if (dateTo) {
      params.set("dateTo", dateTo);
    }
    return params.toString();
  }, [
    page,
    limit,
    includeRead,
    status,
    category,
    priority,
    search,
    dateFrom,
    dateTo,
  ]);

  const fetchNotifications = useCallback(
    async (silent = false) => {
      if (!enabled) {
        if (!silent && isMountedRef.current) {
          setIsLoading(false);
        }

        if (isMountedRef.current) {
          setError(null);
          setState(defaultState);
        }

        return;
      }

      // Stale-response guard instead of an AbortController: aborting an
      // in-flight fetch trips Next's dev overlay ("signal is aborted without
      // reason") even when the rejection is handled, so superseded requests
      // are left to finish and their results are simply ignored.
      const requestId = ++requestSeqRef.current;
      const isStale = () =>
        !isMountedRef.current || requestId !== requestSeqRef.current;

      if (!silent) {
        setIsLoading(true);
      }
      setError(null);

      try {
        const response = await fetch(
          `/api/notifications?${queryString}`,
          {
            method: "GET",
            cache: "no-store",
          }
        );

        if (isStale()) {
          return;
        }

        if (response.status === 403) {
          setState(defaultState);
          setError("Notifications are unavailable for your role.");
          setIsLoading(false);
          return;
        }

        if (!response.ok) {
          const message = await response.text();
          throw new Error(message || "Failed to load notifications");
        }

        const payload: {
          data?: NotificationResponsePayload;
          pagination?: NotificationPagination;
        } & NotificationResponsePayload = await response.json();

        const data =
          payload?.data ?? payload ?? ({} as NotificationResponsePayload);
        const pagination =
          payload?.pagination ??
          defaultState.pagination;

        if (isStale()) {
          return;
        }

        hasLoadedRef.current = true;
        setState({
          notifications: data.notifications ?? [],
          unreadCount: data.unreadCount ?? 0,
          totalCount: data.totalCount ?? 0,
          metrics: data.metrics ?? defaultState.metrics,
          pagination: {
            page: pagination.page ?? page,
            limit: pagination.limit ?? limit,
            total: pagination.total ?? data.totalCount ?? 0,
            totalPages: pagination.totalPages ?? 1,
            hasNext: pagination.hasNext ?? false,
            hasPrev: pagination.hasPrev ?? false,
          },
        });
      } catch (err) {
        if (isStale()) {
          return;
        }

        // A background poll/SSE refresh must not replace already-rendered rows
        // with a full-table error state. Surface failures only until the first
        // successful response; later refreshes can try again silently.
        if (!silent || !hasLoadedRef.current) {
          setError(err instanceof Error ? err.message : "Unknown error");
        }
      } finally {
        // A superseded request must not clear the loading state owned by the
        // newer request that replaced it.
        if (!isStale()) {
          setIsLoading(false);
        }
      }
    },
    [enabled, limit, page, queryString]
  );

  useEffect(() => {
    fetchRef.current = fetchNotifications;
  }, [fetchNotifications]);

  useEffect(() => {
    if (!enabled) {
      // Invalidate any in-flight request so its late response is ignored.
      requestSeqRef.current += 1;

      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }

      setState(defaultState);
      setIsLoading(false);
      setError(null);
      hasLoadedRef.current = false;
      return;
    }

    // Only the very first load shows the loading state; filter/page changes
    // refetch silently so the table keeps its rows instead of collapsing into
    // skeletons on every keystroke or filter click.
    void fetchNotifications(hasLoadedRef.current);
  }, [enabled, fetchNotifications]);

  useEffect(() => {
    if (!enabled || pollInterval <= 0) {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    pollRef.current = setInterval(() => {
      fetchRef.current?.(true);
    }, pollInterval);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [enabled, pollInterval, queryString]);

  useEffect(() => {
    if (!enabled) return;

    return subscribeToNotificationStream(() => {
      fetchRef.current?.(true);
    });
  }, [enabled]);

  const applyLocalReadState = useCallback((ids: string[]) => {
    setState((prev) => {
      if (ids.length === 0) {
        return prev;
      }

      const timestamp = new Date().toISOString();

      const updatedNotifications = prev.notifications.map((notification) =>
        ids.includes(notification.id)
          ? {
              ...notification,
              read: true,
              readAt: timestamp,
            }
          : notification
      );

      // Adjust the GLOBAL unread count by how many visible notifications
      // actually flipped — recomputing from the current page would clobber
      // the server total with a page-local count.
      const flipped = prev.notifications.filter(
        (n) => ids.includes(n.id) && !n.read
      ).length;

      return {
        ...prev,
        notifications: updatedNotifications,
        unreadCount: Math.max(0, prev.unreadCount - flipped),
      };
    });
  }, []);

  const markAsRead = useCallback(
    async (ids: string[]) => {
      if (!enabled) {
        return;
      }

      if (!ids || ids.length === 0) {
        return;
      }

      applyLocalReadState(ids);

      try {
        const response = await fetch("/api/notifications", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ notificationIds: ids, read: true }),
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        refreshNotificationCounts();
        await fetchRef.current?.(true);
      } catch (err) {
        console.error("Failed to mark notifications as read:", err);
        await fetchRef.current?.(true);
      }
    },
    [applyLocalReadState, enabled]
  );

  const markAsUnread = useCallback(
    async (ids: string[]) => {
      if (!enabled || !ids || ids.length === 0) {
        return;
      }

      setState((prev) => {
        const updatedNotifications = prev.notifications.map((notification) =>
          ids.includes(notification.id)
            ? { ...notification, read: false, readAt: null }
            : notification
        );
        // Same delta approach as applyLocalReadState: never replace the
        // global unread count with a page-local recount.
        const flipped = prev.notifications.filter(
          (n) => ids.includes(n.id) && n.read
        ).length;
        return {
          ...prev,
          notifications: updatedNotifications,
          unreadCount: prev.unreadCount + flipped,
        };
      });

      try {
        const response = await fetch("/api/notifications", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notificationIds: ids, read: false }),
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        refreshNotificationCounts();
        await fetchRef.current?.(true);
      } catch (err) {
        console.error("Failed to mark notifications as unread:", err);
        await fetchRef.current?.(true);
      }
    },
    [enabled]
  );

  const markAllAsRead = useCallback(async () => {
    if (!enabled) {
      return;
    }

    const unreadIds = state.notifications
      .filter((n) => !n.read)
      .map((n) => n.id);

    applyLocalReadState(unreadIds);

    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ markAll: true, read: true }),
      });

      if (!response.ok) {
        throw new Error(await response.text());
      }

      refreshNotificationCounts();
      await fetchRef.current?.(true);
    } catch (err) {
      console.error("Failed to mark all notifications as read:", err);
      await fetchRef.current?.(true);
    }
  }, [applyLocalReadState, enabled, state.notifications]);

  const deleteNotification = useCallback(
    async (id: string) => {
      if (!enabled) {
        return false;
      }

      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.filter((n) => n.id !== id),
        totalCount: Math.max(prev.totalCount - 1, 0),
      }));

      try {
        const response = await fetch(`/api/notifications/${id}`, {
          method: "DELETE",
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        refreshNotificationCounts();
        await fetchRef.current?.(true);
        return true;
      } catch (err) {
        console.error("Failed to delete notification:", err);
        await fetchRef.current?.(true);
        return false;
      }
    },
    [enabled]
  );

  const deleteNotifications = useCallback(
    async (ids: string[]) => {
      if (!enabled || ids.length === 0) {
        return false;
      }

      setState((prev) => ({
        ...prev,
        notifications: prev.notifications.filter((n) => !ids.includes(n.id)),
        totalCount: Math.max(prev.totalCount - ids.length, 0),
      }));

      try {
        const response = await fetch(
          `/api/notifications?ids=${ids.join(",")}`,
          { method: "DELETE" }
        );

        if (!response.ok) {
          throw new Error(await response.text());
        }

        refreshNotificationCounts();
        await fetchRef.current?.(true);
        return true;
      } catch (err) {
        console.error("Failed to delete notifications:", err);
        await fetchRef.current?.(true);
        return false;
      }
    },
    [enabled]
  );

  return {
    notifications: state.notifications,
    unreadCount: state.unreadCount,
    totalCount: state.totalCount,
    metrics: state.metrics,
    pagination: state.pagination,
    isLoading,
    error,
    refresh: () => {
      if (!enabled) {
        return;
      }

      // Retry an unsuccessful first load visibly; once data exists, manual
      // refreshes stay silent so the table does not collapse into skeletons.
      return fetchRef.current?.(hasLoadedRef.current);
    },
    markAsRead,
    markAsUnread,
    markAllAsRead,
    deleteNotification,
    deleteNotifications,
  };
}
