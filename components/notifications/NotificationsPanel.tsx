'use client';

import React from 'react';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeletons';
import { tsToMillis } from '@/lib/utils';
import type { UserNotification } from '@/types';

/** Compact relative time: "just now", "5m", "3h", "2d", else a date. */
function relTime(ms: number): string {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/**
 * Shared notification history list — used by the owner & resident routes and
 * the admin drawer. Data + handlers come from the `useNotifications` hook (the
 * parent owns it so the header bell and this list stay in sync).
 */
export function NotificationsPanel({
  notifications,
  loading,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
}: {
  notifications: UserNotification[];
  loading: boolean;
  unreadCount: number;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}) {
  const router = useRouter();

  if (loading && notifications.length === 0) {
    return <ListSkeleton rows={5} />;
  }

  if (notifications.length === 0) {
    return (
      <EmptyState
        icon3d="bell"
        title="No notifications yet"
        description="Updates about rent, maintenance and announcements will show up here."
      />
    );
  }

  const open = (n: UserNotification) => {
    if (!n.read) onMarkRead(n.id);
    if (n.url) router.push(n.url);
  };

  return (
    <div className="space-y-3">
      {unreadCount > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white px-3.5 text-[12.5px] font-bold text-brand-700 press"
          >
            <CheckCheck className="h-4 w-4" /> Mark all read
          </button>
        </div>
      )}
      <ul className="space-y-2">
        {notifications.map((n) => {
          const ms = tsToMillis(n.createdAt);
          return (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => open(n)}
                className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors press ${
                  n.read
                    ? 'border-[#EEE8FD] bg-white'
                    : 'border-brand-100 bg-[image:var(--grad-brand-soft)]'
                }`}
              >
                <span
                  className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                    n.read ? 'bg-transparent' : 'bg-[image:var(--grad-brand)]'
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  {/* Unread is otherwise shown only by tint + dot (colour alone). */}
                  {!n.read && <span className="sr-only">Unread: </span>}
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-bold text-ink">{n.title}</span>
                    <span className="shrink-0 text-[11.5px] font-semibold text-muted">{relTime(ms)}</span>
                  </span>
                  <span className="mt-0.5 block text-[13px] font-medium leading-snug text-ink-2">{n.body}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Icon used by empty states / headers for the notification area. */
export const NotificationsIcon = Bell;
