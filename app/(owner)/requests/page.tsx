'use client';

import React, { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { MessageCircle, Phone, Check, X, Copy, BedDouble, CalendarDays } from 'lucide-react';
import { useOwnerSession } from '@/hooks/useOwner';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { apiPost } from '@/lib/client/api';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { LoadError, NoAccess } from '@/components/ui/load-error';
import { PageHeader, FilterChips } from '@/components/ui/dashboard-kit';
import { ListSkeleton } from '@/components/ui/skeletons';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { JoinThread } from '@/components/join/JoinThread';
import { ConfirmRoomForm, type ConfirmedStay } from '@/components/join/ConfirmRoomForm';
import { errorMessage, formatDateIN, getWhatsAppLink } from '@/lib/utils';
import { copyText } from '@/lib/client/clipboard';

interface OwnerJoinRequest {
  id: string;
  residentName: string;
  residentPhone: string;
  message: string;
  preferredSharing: string | null;
  preferredMoveIn: string | null;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'completed';
  declineReason: string | null;
  roomNumber: string | null;
  bedLabel: string | null;
  unread: number;
  createdAt: string | null;
  updatedAt: string | null;
}

type Tab = 'open' | 'closed';
type Mode = 'chat' | 'confirm' | 'done';

function ago(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

/**
 * Join requests from residents who found the PG in Discover.
 * Flow: New → Accept (opens a private chat; nothing is allocated) → agree on
 * the room → Confirm room (creates the stay, linked to the resident's account).
 */
/** `?id=<requestId>` (from a notification) opens that request directly. */
export default function JoinRequestsPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <JoinRequestsContent />
    </Suspense>
  );
}

function JoinRequestsContent() {
  const { role } = useOwnerSession();
  const isOwner = role !== 'staff';
  const [askConfirm, confirmDialog] = useConfirm();
  const [tab, setTab] = useState<Tab>('open');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('chat');
  const [confirmed, setConfirmed] = useState<ConfirmedStay | null>(null);

  const { data, loading, error, denied, deniedCode, reload } = useAsyncData(
    () => fetchJson<{ requests?: OwnerJoinRequest[] }>(`/api/owners/join-requests?status=${tab}`),
    [tab]
  );
  const requests = data?.requests ?? [];
  const pending = requests.filter((r) => r.status === 'pending');
  const talking = requests.filter((r) => r.status === 'accepted');
  const selected = requests.find((r) => r.id === openId) || null;

  // Deep link from a notification: open that request (look in Closed too).
  const deepId = useSearchParams().get('id');
  const [deepHandled, setDeepHandled] = useState<string | null>(null);
  if (deepId && deepHandled !== deepId && !loading && data) {
    if (requests.some((r) => r.id === deepId)) {
      setDeepHandled(deepId);
      setOpenId(deepId);
      setMode('chat');
      setConfirmed(null);
    } else if (tab === 'open') {
      setTab('closed');
    } else {
      setDeepHandled(deepId);
    }
  }

  const openDrawer = (id: string, m: Mode = 'chat') => {
    setOpenId(id);
    setMode(m);
    setConfirmed(null);
  };
  const closeDrawer = () => {
    setOpenId(null);
    setConfirmed(null);
    reload();
  };

  const accept = async (r: OwnerJoinRequest) => {
    if (busyId) return;
    setBusyId(r.id);
    try {
      await apiPost('/api/owners/join-requests', { requestId: r.id, action: 'accept' });
      toast.success(`Accepted — chat with ${r.residentName} to agree on a room`);
      reload();
      openDrawer(r.id, 'chat');
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not accept the request'));
    } finally {
      setBusyId(null);
    }
  };

  const decline = async (r: OwnerJoinRequest) => {
    if (busyId) return;
    const ok = await askConfirm({
      title: `Decline ${r.residentName}’s request?`,
      message: 'They will be told you can’t take them right now. This can’t be undone.',
      confirmLabel: 'Decline',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(r.id);
    try {
      await apiPost('/api/owners/join-requests', { requestId: r.id, action: 'decline' });
      toast.success('Request declined');
      if (openId === r.id) setOpenId(null);
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not decline the request'));
    } finally {
      setBusyId(null);
    }
  };

  const greeting = (r: OwnerJoinRequest) =>
    getWhatsAppLink(r.residentPhone, `Hi ${r.residentName}, this is about your PGPass request to join our PG.`);

  if (denied) {
    return (
      <div className="space-y-5">
        <PageHeader icon="users" tint="violet" title="Join" highlight="Requests" />
        <NoAccess what="join requests" permission="Manage residents" featureDisabled={deniedCode === 'FEATURE_DISABLED'} isOwner={isOwner} />
      </div>
    );
  }

  const renderCard = (r: OwnerJoinRequest) => (
    <article key={r.id} className="app-card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <Avatar name={r.residentName} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-[15px] font-extrabold text-ink">{r.residentName}</h3>
            <StatusBadge domain="join" status={r.status} />
            {r.unread > 0 && (
              <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-white">
                {r.unread} new
              </span>
            )}
          </div>
          <p className="mt-0.5 font-mono-numbers text-[12.5px] font-medium text-muted">
            {r.residentPhone} <span className="font-sans">· as entered by the resident</span>
          </p>
          <p className="text-[12px] font-medium text-muted">Requested {ago(r.createdAt)}</p>
        </div>
      </div>

      {(r.message || r.preferredSharing || r.preferredMoveIn) && (
        <div className="space-y-1.5 rounded-2xl bg-brand-50/60 px-3 py-2.5 text-[13px] text-ink-2">
          {r.message && <p className="whitespace-pre-wrap break-words font-medium">“{r.message}”</p>}
          <div className="flex flex-wrap gap-3 text-[12px] font-semibold">
            {r.preferredSharing && (
              <span className="inline-flex items-center gap-1">
                <BedDouble className="h-3.5 w-3.5 text-brand" /> {r.preferredSharing}-sharing
              </span>
            )}
            {r.preferredMoveIn && (
              <span className="inline-flex items-center gap-1">
                <CalendarDays className="h-3.5 w-3.5 text-brand" /> from {formatDateIN(r.preferredMoveIn)}
              </span>
            )}
          </div>
        </div>
      )}

      {r.status === 'completed' && (
        <p className="text-[13px] font-semibold text-success-ink">
          Room {r.roomNumber} · Bed {r.bedLabel} confirmed
        </p>
      )}
      {r.status === 'declined' && r.declineReason && (
        <p className="text-[13px] font-medium text-muted">Reason: {r.declineReason}</p>
      )}

      <div className="flex flex-wrap gap-2">
        {r.status === 'pending' && (
          <>
            <Button variant="solid" onClick={() => accept(r)} loading={busyId === r.id} className="min-h-11">
              <Check className="h-4 w-4" /> Accept &amp; chat
            </Button>
            <Button variant="outline" onClick={() => decline(r)} disabled={busyId === r.id} className="min-h-11">
              <X className="h-4 w-4" /> Decline
            </Button>
          </>
        )}
        {r.status === 'accepted' && (
          <>
            <Button variant="solid" onClick={() => openDrawer(r.id, 'chat')} className="min-h-11">
              <MessageCircle className="h-4 w-4" /> Chat
            </Button>
            <Button variant="soft" onClick={() => openDrawer(r.id, 'confirm')} className="min-h-11">
              <BedDouble className="h-4 w-4" /> Confirm room
            </Button>
            <Button variant="ghost" onClick={() => decline(r)} disabled={busyId === r.id} className="min-h-11">
              Decline
            </Button>
          </>
        )}
        {(r.status === 'completed' || r.status === 'declined' || r.status === 'cancelled') && (
          <Button variant="outline" onClick={() => openDrawer(r.id, 'chat')} className="min-h-11">
            <MessageCircle className="h-4 w-4" /> View conversation
          </Button>
        )}
        {(r.status === 'pending' || r.status === 'accepted') && r.residentPhone && (
          <>
            <a
              href={`tel:+91${r.residentPhone.replace(/\D/g, '').slice(-10)}`}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-white px-4 text-[13px] font-bold text-ink-2 press"
              aria-label={`Call ${r.residentName}`}
            >
              <Phone className="h-4 w-4 text-brand" /> Call
            </a>
            <a
              href={greeting(r)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-white px-4 text-[13px] font-bold text-ink-2 press"
              aria-label={`WhatsApp ${r.residentName}`}
            >
              <MessageCircle className="h-4 w-4 text-success" /> WhatsApp
            </a>
          </>
        )}
      </div>
    </article>
  );

  return (
    <div className="space-y-5 text-left">
      {confirmDialog}
      <PageHeader
        icon="users"
        tint="violet"
        title="Join"
        highlight="Requests"
        subtitle={
          tab === 'open'
            ? `${pending.length} new · ${talking.length} in conversation`
            : 'Confirmed, declined and withdrawn requests'
        }
      />

      <FilterChips<Tab>
        options={[
          { value: 'open', label: 'Open', count: tab === 'open' ? requests.length : undefined },
          { value: 'closed', label: 'Closed' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {error ? (
        <LoadError message={error} onRetry={reload} title="Couldn’t load join requests" />
      ) : loading ? (
        <ListSkeleton rows={3} />
      ) : requests.length === 0 ? (
        <div className="app-card p-2">
          <EmptyState
            illustration="clipboard"
            title={tab === 'open' ? 'No open requests' : 'Nothing here yet'}
            description={
              tab === 'open'
                ? 'Residents who find your PG in Discover and ask to join appear here. Turn on Settings → Public Listing to be discoverable.'
                : 'Requests you confirm or decline, and ones residents withdraw, are kept here.'
            }
          />
        </div>
      ) : tab === 'open' ? (
        <div className="space-y-5">
          {pending.length > 0 && (
            <section className="space-y-3">
              <h2 className="px-1 text-[13px] font-extrabold uppercase tracking-wide text-muted">New</h2>
              {pending.map(renderCard)}
            </section>
          )}
          {talking.length > 0 && (
            <section className="space-y-3">
              <h2 className="px-1 text-[13px] font-extrabold uppercase tracking-wide text-muted">
                In conversation — agree on a room, then confirm it
              </h2>
              {talking.map(renderCard)}
            </section>
          )}
        </div>
      ) : (
        <div className="space-y-3">{requests.map(renderCard)}</div>
      )}

      <Drawer
        isOpen={!!selected}
        onClose={closeDrawer}
        title={selected ? selected.residentName : 'Request'}
        description={
          mode === 'confirm'
            ? 'Pick the exact bed you agreed on. This creates their stay.'
            : mode === 'done'
              ? 'Share the resident pass so they can pay rent and see their stay.'
              : 'Private chat with the resident — agree on room, rent and move-in date.'
        }
        width="md"
      >
        {selected && mode === 'chat' && (
          <div className="space-y-3">
            <JoinThread requestId={selected.id} otherPartyLabel={selected.residentName} onChanged={reload} />
            {selected.status === 'accepted' && (
              <Button variant="solid" size="full" onClick={() => setMode('confirm')} className="!h-12">
                <BedDouble className="h-4 w-4" /> Confirm room
              </Button>
            )}
          </div>
        )}
        {selected && mode === 'confirm' && (
          <ConfirmRoomForm
            requestId={selected.id}
            residentName={selected.residentName}
            residentPhone={selected.residentPhone}
            preferredMoveIn={selected.preferredMoveIn}
            onCancel={() => setMode('chat')}
            onDone={(stay) => {
              setConfirmed(stay);
              setMode('done');
            }}
          />
        )}
        {mode === 'done' && confirmed && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-success-bg px-4 py-3 text-[14px] font-semibold text-success-ink">
              {confirmed.tenant.name} → Room {confirmed.tenant.roomNumber} · Bed {confirmed.tenant.bedLabel}. Their
              stay now shows in their PGPass app.
            </div>
            <p className="text-[13px] font-medium text-ink-2">
              Their pass PIN is the last 4 digits of {confirmed.tenant.phone}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="min-h-11"
                onClick={async () => {
                  const ok = await copyText(confirmed.portalUrl);
                  toast[ok ? 'success' : 'error'](ok ? 'Pass link copied' : 'Couldn’t copy — long-press the link');
                }}
              >
                <Copy className="h-4 w-4" /> Copy pass link
              </Button>
              <a
                href={getWhatsAppLink(
                  confirmed.tenant.phone,
                  `Hi ${confirmed.tenant.name}, your room is confirmed (Room ${confirmed.tenant.roomNumber}, Bed ${confirmed.tenant.bedLabel}). Your resident pass: ${confirmed.portalUrl} — PIN: last 4 digits of your phone.`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-success px-4 text-[13px] font-bold text-white press"
              >
                <MessageCircle className="h-4 w-4" /> Send on WhatsApp
              </a>
            </div>
            <Button variant="ghost" size="full" onClick={closeDrawer}>
              Done
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
