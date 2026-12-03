'use client';

import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { MessageCircle, Phone, Search, ArrowRight, MapPin } from 'lucide-react';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { apiPost } from '@/lib/client/api';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { LoadError } from '@/components/ui/load-error';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { CardListSkeleton } from '@/components/ui/skeletons';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { JoinThread } from '@/components/join/JoinThread';
import { errorMessage, getWhatsAppLink } from '@/lib/utils';

interface MyJoinRequest {
  id: string;
  pgName: string;
  area: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'completed';
  message: string;
  declineReason: string | null;
  ownerName: string | null;
  ownerPhone: string | null;
  tenantId: string | null;
  roomNumber: string | null;
  bedLabel: string | null;
  unread: number;
  createdAt: string | null;
}

const LABEL: Record<MyJoinRequest['status'], string> = {
  pending: 'Waiting for the owner',
  accepted: 'Accepted — let’s talk',
  completed: 'Room confirmed',
  declined: 'Declined',
  cancelled: 'Withdrawn',
};

const HINT: Record<MyJoinRequest['status'], string> = {
  pending: 'The owner will review your request. You’ll get a notification when they reply.',
  accepted: 'Chat or call the owner to agree on the room, rent and move-in date. The owner then confirms your room.',
  completed: 'Your stay is set up — see it on your Home.',
  declined: 'This PG can’t take you right now. Try another PG in Discover.',
  cancelled: 'You withdrew this request.',
};

/** The resident's join requests: status, owner contact + chat once accepted. */
/** `?id=<requestId>` (from a notification) opens that conversation directly. */
export default function MyRequestsPage() {
  return (
    <Suspense fallback={<CardListSkeleton rows={2} height="h-[140px]" />}>
      <MyRequestsContent />
    </Suspense>
  );
}

function MyRequestsContent() {
  const [askConfirm, confirmDialog] = useConfirm();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);

  const { data, loading, error, reload } = useAsyncData(
    () => fetchJson<{ requests?: MyJoinRequest[] }>('/api/resident/join-requests'),
    []
  );
  const requests = data?.requests ?? [];
  const chat = requests.find((r) => r.id === chatId) || null;

  const deepId = useSearchParams().get('id');
  const [deepHandled, setDeepHandled] = useState<string | null>(null);
  if (deepId && deepHandled !== deepId && !loading && data) {
    setDeepHandled(deepId);
    if (requests.some((r) => r.id === deepId)) setChatId(deepId);
  }

  const cancel = async (r: MyJoinRequest) => {
    if (busyId) return;
    const ok = await askConfirm({
      title: `Withdraw your request to ${r.pgName}?`,
      message: 'The owner will be told you’re no longer interested. You can send a new request later.',
      confirmLabel: 'Withdraw',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(r.id);
    try {
      await apiPost(`/api/resident/join-requests/${encodeURIComponent(r.id)}/cancel`);
      toast.success('Request withdrawn');
      if (chatId === r.id) setChatId(null);
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not withdraw the request'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 pt-2 text-left">
      {confirmDialog}
      <PageHeader icon="home-blue" tint="sky" title="My" highlight="Requests" subtitle="PGs you asked to join" />

      {error ? (
        <LoadError message={error} onRetry={reload} title="Couldn’t load your requests" />
      ) : loading ? (
        <CardListSkeleton rows={2} height="h-[140px]" />
      ) : requests.length === 0 ? (
        <div className="app-card p-2">
          <EmptyState
            illustration="clipboard"
            title="No requests yet"
            description="Find a PG you like in Discover and ask to join — the owner can then chat with you and confirm your room."
            action={
              <Link href="/resident/discover" className="btn-pill">
                <Search className="h-4 w-4" /> Discover PGs
              </Link>
            }
          />
        </div>
      ) : (
        <div className="space-y-3 stagger">
          {requests.map((r) => (
            <article key={r.id} className="app-card space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[16px] font-extrabold text-ink">{r.pgName}</h3>
                  {r.area && (
                    <p className="mt-0.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-muted">
                      <MapPin className="h-3.5 w-3.5" /> {r.area}
                    </p>
                  )}
                </div>
                <StatusBadge domain="join" status={r.status} label={LABEL[r.status]} />
              </div>

              <p className="text-[13px] font-medium leading-relaxed text-ink-2">{HINT[r.status]}</p>

              {r.status === 'declined' && r.declineReason && (
                <p className="rounded-xl bg-danger-bg px-3 py-2 text-[13px] font-medium text-danger-ink">
                  “{r.declineReason}”
                </p>
              )}

              {r.status === 'completed' && r.tenantId && (
                <Link
                  href={`/resident/tenancy/${r.tenantId}`}
                  className="flex min-h-11 items-center justify-between rounded-2xl bg-success-bg px-4 py-3 text-[14px] font-bold text-success-ink press"
                >
                  Room {r.roomNumber} · Bed {r.bedLabel}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}

              {r.status === 'accepted' && (
                <div className="space-y-2">
                  {r.ownerName && (
                    <p className="text-[12.5px] font-semibold text-muted">Owner: {r.ownerName}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="solid" onClick={() => setChatId(r.id)} className="min-h-11">
                      <MessageCircle className="h-4 w-4" /> Chat
                      {r.unread > 0 && (
                        <span className="ml-1 rounded-full bg-white/90 px-1.5 text-[11px] font-bold text-brand">
                          {r.unread}
                        </span>
                      )}
                    </Button>
                    {r.ownerPhone && (
                      <>
                        <a
                          href={`tel:+91${r.ownerPhone.replace(/\D/g, '').slice(-10)}`}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-white px-4 text-[13px] font-bold text-ink-2 press"
                          aria-label={`Call ${r.pgName}`}
                        >
                          <Phone className="h-4 w-4 text-brand" /> Call
                        </a>
                        <a
                          href={getWhatsAppLink(r.ownerPhone, `Hi, I sent a PGPass request to join ${r.pgName}.`)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-white px-4 text-[13px] font-bold text-ink-2 press"
                          aria-label={`WhatsApp ${r.pgName}`}
                        >
                          <MessageCircle className="h-4 w-4 text-success" /> WhatsApp
                        </a>
                      </>
                    )}
                  </div>
                </div>
              )}

              {(r.status === 'pending' || r.status === 'accepted') && (
                <Button
                  variant="ghost"
                  onClick={() => cancel(r)}
                  disabled={busyId === r.id}
                  className="min-h-11 !px-0 text-[13px] text-muted"
                >
                  Withdraw request
                </Button>
              )}
              {(r.status === 'completed' || r.status === 'declined' || r.status === 'cancelled') && (
                <Button variant="ghost" onClick={() => setChatId(r.id)} className="min-h-11 !px-0 text-[13px]">
                  View conversation
                </Button>
              )}
            </article>
          ))}
        </div>
      )}

      <Drawer
        isOpen={!!chat}
        onClose={() => {
          setChatId(null);
          reload();
        }}
        title={chat ? chat.pgName : 'Conversation'}
        description="Private chat with the PG owner."
        width="md"
      >
        {chat && (
          <JoinThread
            requestId={chat.id}
            otherPartyLabel={chat.pgName}
            emptyHint="Say hello and ask about rooms, rent and your move-in date."
          />
        )}
      </Drawer>
    </div>
  );
}
