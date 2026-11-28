'use client';

import React from 'react';
import { Bell } from 'lucide-react';

/**
 * Bell button for the global header. Shows a BRAND-GRADIENT dot (not red) in the
 * top-right corner when there are unread notifications. Tapping it opens the
 * notification center (route or drawer, wired by the parent via `onClick`).
 */
export function NotificationBell({
  unreadCount,
  onClick,
  className = '',
}: {
  unreadCount: number;
  onClick: () => void;
  className?: string;
}) {
  const hasUnread = unreadCount > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={hasUnread ? `Notifications (${unreadCount} unread)` : 'Notifications'}
      className={`relative grid h-11 w-11 place-items-center rounded-full border border-white bg-white/90 text-ink shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)] press ${className}`}
    >
      <Bell className="h-5 w-5" strokeWidth={2.1} />
      {hasUnread && (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 h-3 w-3 rounded-full bg-[image:var(--grad-brand)] ring-2 ring-white"
        />
      )}
    </button>
  );
}
