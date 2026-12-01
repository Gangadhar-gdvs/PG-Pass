'use client';

import React from 'react';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { NotificationsPanel } from '@/components/notifications/NotificationsPanel';
import { useNotifications } from '@/hooks/useNotifications';
import { LoadError } from '@/components/ui/load-error';

export default function ResidentNotificationsPage() {
  const { notifications, loading, error, reload, unreadCount, markRead, markAllRead } =
    useNotifications({ full: true });

  return (
    <div className="space-y-5">
      <PageHeader
        icon="bell"
        tint="violet"
        title="Notifications"
        subtitle="Updates from your PG."
      />
      {error && notifications.length === 0 ? (
        <LoadError message={error} onRetry={reload} />
      ) : (
        <NotificationsPanel
          notifications={notifications}
          loading={loading}
          unreadCount={unreadCount}
          onMarkRead={markRead}
          onMarkAllRead={markAllRead}
        />
      )}
    </div>
  );
}
