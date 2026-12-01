'use client';

import React, { useState } from 'react';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Drawer } from '@/components/ui/drawer';
import { NotificationsPanel } from '@/components/notifications/NotificationsPanel';
import { useNotifications } from '@/hooks/useNotifications';
import { useOwnerSession } from '@/hooks/useOwner';
import { LoadError } from '@/components/ui/load-error';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { apiPost } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import type { Tenant } from '@/types';
import { Send, Plus } from 'lucide-react';
import toast from 'react-hot-toast';

export default function OwnerNotificationsPage() {
  const { notifications, loading, error, reload, unreadCount, markRead, markAllRead, refresh } =
    useNotifications({ full: true });
  const { role } = useOwnerSession();
  // Composing is owner-only on the server (POST /api/notifications/compose).
  const canCompose = role !== 'staff';
  const [composeOpen, setComposeOpen] = useState(false);

  return (
    <div className="space-y-5">
      <PageHeader
        icon="bell"
        tint="violet"
        title="Notifications"
        subtitle="Your alerts and announcements."
        actions={
          canCompose ? (
            <Button type="button" size="sm" onClick={() => setComposeOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> New notification
            </Button>
          ) : undefined
        }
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

      {canCompose && (
        <ComposeDrawer open={composeOpen} onClose={() => setComposeOpen(false)} onSent={refresh} />
      )}
    </div>
  );
}

function ComposeDrawer({
  open,
  onClose,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const { data, loading } = useAsyncData<{ tenants: Tenant[] }>(
    () => fetchJson('/api/tenants'),
    [open],
    { enabled: open }
  );
  const tenants = (data?.tenants || []).filter((t) => !t.deletedAt);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const send = async () => {
    if (selected.size === 0) return toast.error('Select at least one resident.');
    if (title.trim().length < 2 || body.trim().length < 2) {
      return toast.error('Add a title and message.');
    }
    setSending(true);
    try {
      const res = await apiPost<{ sent: number; skipped: number }>('/api/notifications/compose', {
        tenantIds: Array.from(selected),
        title: title.trim(),
        body: body.trim(),
      });
      toast.success(
        `Sent to ${res.sent} resident${res.sent === 1 ? '' : 's'}${
          res.skipped ? ` · ${res.skipped} not registered` : ''
        }.`
      );
      setSelected(new Set());
      setTitle('');
      setBody('');
      onSent();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not send notification. Please try again.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Drawer isOpen={open} onClose={onClose} title="New notification" width="md">
      <div className="space-y-5">
        <Input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        <textarea
          placeholder="Message"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={2000}
          rows={4}
          className="w-full rounded-2xl border border-[#EEE8FD] bg-white px-3.5 py-3 text-[14px] text-ink shadow-inner outline-none focus:border-brand"
        />

        <div>
          <p className="mb-2 text-[12.5px] font-bold uppercase tracking-wide text-muted">
            Residents ({selected.size} selected)
          </p>
          {loading ? (
            <p className="text-sm text-muted">Loading residents…</p>
          ) : tenants.length === 0 ? (
            <p className="text-sm text-muted">No residents yet.</p>
          ) : (
            <div className="max-h-[40vh] space-y-1.5 overflow-y-auto no-scrollbar">
              {tenants.map((t) => {
                const on = selected.has(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggle(t.id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left press ${
                      on ? 'border-brand-100 bg-[image:var(--grad-brand-soft)]' : 'border-[#EEE8FD] bg-white'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[14px] font-bold text-ink">{t.name}</span>
                      <span className="block truncate text-[12px] font-medium text-muted">
                        {t.roomNumber ? `Room ${t.roomNumber}` : ''} {t.bedLabel || ''}
                      </span>
                    </span>
                    <span
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
                        on ? 'border-transparent bg-[image:var(--grad-brand)] text-white' : 'border-[#D9D0F5]'
                      }`}
                    >
                      {on && '✓'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <Button type="button" size="full" onClick={send} disabled={sending}>
          <Send className="mr-1.5 h-4 w-4" /> {sending ? 'Sending…' : 'Send notification'}
        </Button>
      </div>
    </Drawer>
  );
}
