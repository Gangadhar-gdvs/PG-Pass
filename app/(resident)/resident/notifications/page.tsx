'use client';

import React from 'react';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { NotificationsPanel } from '@/components/notifications/NotificationsPanel';
import { useNotifications } from '@/hooks/useNotifications';

export default function ResidentNotificationsPage() {
  const { notifications, loading, unreadCount, markRead, markAllRead } = useNotifications();

  return (
    <div className="space-y-5">
      <PageHeader
        icon="bell"
        tint="violet"
        title="Notifications"
        subtitle="Updates from your PG."
      />
      <NotificationsPanel
        notifications={notifications}
        loading={loading}
        unreadCount={unreadCount}
        onMarkRead={markRead}
        onMarkAllRead={markAllRead}
      />
    </div>
  );
}
