'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import type { UserNotification } from '@/types';

interface NotificationsResponse {
  notifications: UserNotification[];
  unreadCount: number;
}

/** Fired after mark-read so every bell (a separate hook instance) re-counts. */
const NOTIFICATIONS_CHANGED_EVENT = 'pgp:notifications-changed';
/** The header bell re-counts at most this often (focus / navigation triggers). */
const COUNT_REFRESH_MIN_MS = 60_000;

function announceChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

/**
 * The signed-in user's notifications.
 *
 * - Default (count mode, used by the shells' header bell): ONE aggregation read
 *   via `?countOnly=1`, refreshed at most once a minute on navigation or when
 *   the window regains focus, and immediately after a mark-read anywhere. The
 *   bell stays silent on errors (it simply shows no dot).
 * - `{ full: true }` (the notifications pages): loads the list (up to 50) +
 *   unread count, exposes `error`/`reload` so a failed first load shows a real
 *   error with Retry instead of "No notifications yet".
 */
export function useNotifications(options: { full?: boolean } = {}) {
  const full = options.full === true;
  const pathname = usePathname();
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);
  const lastCountAt = useRef(0);

  const refresh = useCallback(async () => {
    const my = ++runId.current;
    try {
      const res = await apiGet<NotificationsResponse>('/api/notifications');
      if (my !== runId.current) return;
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
      setError(null);
    } catch (e: unknown) {
      if (my === runId.current) setError(errorMessage(e, "Couldn't load your notifications. Please try again."));
    } finally {
      if (my === runId.current) setLoading(false);
    }
  }, []);

  const refreshCount = useCallback(async (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastCountAt.current < COUNT_REFRESH_MIN_MS) return;
    lastCountAt.current = now;
    const my = ++runId.current;
    try {
      const res = await apiGet<{ unreadCount?: number }>('/api/notifications?countOnly=1');
      if (my !== runId.current) return;
      setUnreadCount(res.unreadCount || 0);
    } catch {
      /* silent — bell simply shows no unread dot */
    } finally {
      if (my === runId.current) setLoading(false);
    }
  }, []);

  // Full mode: load the list once on mount (setState happens only after the
  // awaited fetch, never synchronously in the effect body).
  useEffect(() => {
    if (!full) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [full, refresh]);

  // Count mode: first count on mount, then focus/visibility + mark-read events.
  useEffect(() => {
    if (full) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshCount(true);
    const onFocus = () => {
      if (document.visibilityState === 'visible') void refreshCount(false);
    };
    const onChanged = () => void refreshCount(true);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    };
  }, [full, refreshCount]);

  // Count mode: navigation keeps the bell current, throttled to once a minute.
  useEffect(() => {
    if (full) return;
    // setState only happens after the awaited fetch (and is throttled).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshCount(false);
  }, [full, pathname, refreshCount]);

  /** Retry after a failed load (full mode). */
  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    void refresh();
  }, [refresh]);

  const markRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id && !n.read ? { ...n, read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
    try {
      await apiPost('/api/notifications/read', { id });
    } catch {
      /* best-effort; next refresh reconciles */
    } finally {
      announceChanged();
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
      announceChanged();
      // Reconcile with server truth (e.g. if the user had a very large backlog).
      if (full) void refresh();
    }
  }, [full, refresh]);

  return { notifications, unreadCount, loading, error, refresh, reload, markRead, markAllRead };
}
