'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/client/api';
import type { UserNotification } from '@/types';

interface NotificationsResponse {
  notifications: UserNotification[];
  unreadCount: number;
}

/**
 * Loads the signed-in user's notifications + unread count from
 * /api/notifications. Refetches on route change (cheap, keeps the bell dot
 * current) and exposes markRead / markAllRead with optimistic updates.
 * Degrades silently on error (bell just shows no dot).
 */
export function useNotifications() {
  const pathname = usePathname();
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const runId = useRef(0);

  const refresh = useCallback(async () => {
    const my = ++runId.current;
    try {
      const res = await apiGet<NotificationsResponse>('/api/notifications');
      if (my !== runId.current) return;
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch {
      /* silent — bell simply shows no unread dot */
    } finally {
      if (my === runId.current) setLoading(false);
    }
  }, []);

  // Initial load + refresh whenever the route changes. `refresh` only calls
  // setState in an async continuation (after the fetch), not synchronously, so
  // this is a standard data-fetch effect.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh, pathname]);

  const markRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id && !n.read ? { ...n, read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await apiPost('/api/notifications/read', { id });
    } catch {
      /* best-effort; next refresh reconciles */
    }
  }, []);

  const markAllRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })));
    setUnreadCount(0);
    try {
      await apiPost('/api/notifications/read', { all: true });
    } catch {
      /* best-effort */
    } finally {
      // Reconcile with server truth (e.g. if the user had a very large backlog).
      void refresh();
    }
  }, [refresh]);

  return { notifications, unreadCount, loading, refresh, markRead, markAllRead };
}
