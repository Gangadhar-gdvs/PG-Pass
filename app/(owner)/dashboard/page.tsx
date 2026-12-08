'use client';

import React, { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { ArrowRight, BedDouble, ChevronDown, FileSpreadsheet, Layers, MapPin, ShieldCheck, UserPlus } from 'lucide-react';
import { useOwnerSession } from '@/hooks/useOwner';
import { apiGet, apiPatch } from '@/lib/client/api';
import { errorMessage, formatCurrency } from '@/lib/utils';
import { canAccessPage, hasAnyPermission } from '@/lib/constants/navAccess';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import type { RentRecord } from '@/types';
import {
  HeroAction,
  HeroHeader,
  InfoBanner,
  QuickActionGrid,
  type QuickAction,
} from '@/components/ui/dashboard-kit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PanelSkeleton, StatGridSkeleton } from '@/components/ui/skeletons';
import { StatsBar, StatsRow } from '@/components/owner/StatsBar';
import { WhatsAppReminderModal } from '@/components/owner/WhatsAppReminderModal';
import { BankCsvReconciler } from '@/components/owner/BankCsvReconciler';
import { OccupancySummary } from '@/components/owner/OccupancySummary';
import { OwnerDataError } from '@/components/owner/OwnerDataError';
import { useCurrentPeriod, useOwnerData } from '@/components/owner/useOwnerData';
import { LIVE_LIST_LIMIT } from '@/lib/constants/limits';

// First-time onboarding only — load the 4-step wizard on demand.
const PropertySetupWizard = dynamic(
  () => import('@/components/owner/PropertySetupWizard').then((m) => m.PropertySetupWizard),
  { loading: () => <Skeleton className="h-96 w-full rounded-3xl" /> }
);

type Defaulter = RentRecord & { daysOverdue: number; lateFeePaise: number; outstandingPaise: number };

/** Loading state shaped like Home (hero · stats · panels · occupancy). */
function OwnerHomeSkeleton() {
  return (
    <div className="space-y-5" role="status">
      <span className="sr-only">Loading your dashboard…</span>
      <Skeleton className="h-44 w-full rounded-3xl" />
      <StatGridSkeleton count={4} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <PanelSkeleton height="h-60" />
        <PanelSkeleton height="h-60" />
      </div>
      <PanelSkeleton height="h-48" />
    </div>
  );
}

/**
 * Owner Home: greeting, whole-PG stats, alerts (overdue rent, deposit refunds,
 * join requests, setup prompts), quick actions and a read-only occupancy
 * snapshot. Managing beds — the grid, the bed drawer, adding rooms — lives on
 * Rooms & Beds (`/beds`).
 */
export default function OwnerDashboardPage() {
  const router = useRouter();
  const { phoneNumber, role, permissions } = useOwnerSession();
  // Staff only see actions their permissions allow (the API enforces the same).
  const canPage = (href: string) => canAccessPage(href, role, permissions);
  const canTenants = hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.MANAGE_TENANTS]);
  const canRent = hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.COLLECT_RENT]);
  // Adding rooms writes beds only (never the profile): owner or Manage beds.
  const canAddRooms = hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.MANAGE_BEDS]);
  const isStaff = role === 'staff';

  const period = useCurrentPeriod();
  const {
    ownerId,
    propertyFilter,
    owner,
    setOwner,
    loadingOwner,
    beds,
    bedsLoading,
    tenants,
    rentRecords,
    summary,
    paidSignature,
    noResidentAccess,
    loadFailed,
    serverOnlyFailure,
  } = useOwnerData(period);

  // Gate for NON-CRITICAL loads (overdue list, refunds, join requests): they only
  // feed banners, so wait until the profile is in and the browser is idle.
  const [secondaryReady, setSecondaryReady] = useState(false);
  useEffect(() => {
    if (!owner) return;
    // requestIdleCallback isn't in every TS DOM lib target — narrow it instead of
    // casting to `any`. Falls back to setTimeout where unsupported (Safari).
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const schedule: (cb: () => void) => number =
      typeof w.requestIdleCallback === 'function'
        ? (cb) => w.requestIdleCallback!(cb, { timeout: 2000 })
        : (cb) => window.setTimeout(cb, 300);
    const cancel: (id: number) => void =
      typeof w.cancelIdleCallback === 'function' ? w.cancelIdleCallback : window.clearTimeout;
    const id = schedule(() => setSecondaryReady(true));
    return () => cancel(id);
  }, [owner]);

  const canMoneyAlerts = canTenants || canRent; // same gate as the defaulters / refunds APIs
  const canJoinRequests = canPage('/requests');

  // Overdue unpaid rent across all months. Re-fetches only when paid-state flips.
  const [defaulters, setDefaulters] = useState<Defaulter[]>([]);
  const [showDefaulters, setShowDefaulters] = useState(false);
  useEffect(() => {
    if (!ownerId || !secondaryReady || !canMoneyAlerts) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiGet<{ defaulters?: Defaulter[] }>('/api/rent/defaulters');
        if (!cancelled) setDefaulters(data.defaulters || []);
      } catch {
        /* non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerId, propertyFilter, secondaryReady, paidSignature, canMoneyAlerts]);

  // Security-deposit refunds owed to residents who left / are leaving.
  const [pendingRefunds, setPendingRefunds] = useState<Array<{ id: string; tenantName?: string; amountPaise: number }>>([]);
  const [refundBusyId, setRefundBusyId] = useState<string | null>(null);
  useEffect(() => {
    if (!ownerId || !secondaryReady || !canMoneyAlerts) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiGet<{ refunds?: typeof pendingRefunds }>('/api/deposits/refunds');
        if (!cancelled) setPendingRefunds(data.refunds || []);
      } catch {
        /* non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerId, propertyFilter, secondaryReady, canMoneyAlerts]);

  // Residents asking to join (public PG discovery) — handled on /requests.
  const [joinRequestCount, setJoinRequestCount] = useState(0);
  useEffect(() => {
    if (!ownerId || !secondaryReady || !canJoinRequests) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await apiGet<{ requests?: unknown[] }>('/api/owners/join-requests?status=pending');
        if (!cancelled) setJoinRequestCount(Array.isArray(data.requests) ? data.requests.length : 0);
      } catch {
        /* non-fatal */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerId, secondaryReady, canJoinRequests]);

  const markRefundIssued = async (depositId: string) => {
    if (refundBusyId) return;
    setRefundBusyId(depositId);
    try {
      await apiPatch(`/api/deposits/refunds/${depositId}`, {});
      toast.success('Refund marked as paid out');
      setPendingRefunds((list) => list.filter((r) => r.id !== depositId));
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not update refund'));
    } finally {
      setRefundBusyId(null);
    }
  };

  const [showReminderModal, setShowReminderModal] = useState(false);
  const [showBankReconciler, setShowBankReconciler] = useState(false);
  const [emailReminding, setEmailReminding] = useState(false);
  // Stable: drawers re-run their focus effect when onClose changes, and live
  // snapshots re-render this page while a drawer may be in use.
  const closeReminders = useCallback(() => setShowReminderModal(false), []);
  const closeBankReconciler = useCallback(() => setShowBankReconciler(false), []);

  // One-button "send rent reminders from the owner's own Gmail". If Gmail isn't
  // connected / available, nudge to Settings or the WhatsApp flow.
  const handleEmailReminders = async () => {
    if (emailReminding) return;
    setEmailReminding(true);
    try {
      // A big PG is sent in rounds: the server works ~20 s per call and returns
      // `nextCursor` until every unpaid resident has been tried.
      let sent = 0;
      let skippedCount = 0;
      let cursor: string | null = null;
      for (let round = 0; round < 25; round++) {
        const res: Response = await fetch('/api/rent/send-reminders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ period, ...(cursor ? { cursor } : {}) }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (data.code === 'GMAIL_NOT_CONNECTED') {
            toast.error('Connect your Gmail in Settings to send email reminders.');
          } else if (data.code === 'GMAIL_UNAVAILABLE') {
            toast('Email reminders aren’t enabled — use WhatsApp reminders instead.');
            setShowReminderModal(true);
          } else if (sent > 0) {
            toast.error(`Emailed ${sent} reminder${sent === 1 ? '' : 's'}, then stopped: ${data.error || 'please try again'}`);
          } else {
            throw new Error(data.error || 'Could not send reminders');
          }
          return;
        }
        sent += data.sent || 0;
        skippedCount += data.skippedCount || 0;
        cursor = data.nextCursor ?? null;
        if (!cursor) break;
        toast.loading(`Emailed ${sent} so far…`, { id: 'email-reminders' });
      }
      toast.dismiss('email-reminders');
      if (sent === 0 && skippedCount === 0) {
        toast('No unpaid residents to remind this month.');
      } else {
        toast.success(`Emailed ${sent} reminder${sent === 1 ? '' : 's'}${skippedCount ? ` · ${skippedCount} skipped (no email or reminded recently)` : ''}`);
      }
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not send email reminders'));
    } finally {
      toast.dismiss('email-reminders');
      setEmailReminding(false);
    }
  };

  if (loadingOwner) return <OwnerHomeSkeleton />;
  if (loadFailed) return <OwnerDataError title="Couldn’t load your dashboard" serverOnly={serverOnlyFailure} />;

  // ---------------- FIRST-TIME PG ONBOARDING ----------------
  if (!owner) {
    return (
      <PropertySetupWizard
        initialOwnerPhone={phoneNumber || ''}
        onComplete={(newOwner) => {
          setOwner(newOwner);
          // A fresh load guarantees the new profile + generated beds are both
          // reflected everywhere (listeners started while there was no PG).
          window.location.reload();
        }}
      />
    );
  }

  // ---------------- Presentation-only derivations ----------------
  const canBedsPage = canPage('/beds');
  const ownerFirstLine = (owner.name || '').trim();
  // Greet the owner by name (staff see the PG name — the profile is the owner's).
  const heroName = !isStaff && ownerFirstLine ? ownerFirstLine : owner.pgName;
  const heroArea = (owner.area || owner.city || '').trim();
  const heroPlace =
    heroName === owner.pgName
      ? [owner.area, owner.city].filter(Boolean).join(', ') || 'Live occupancy & automated rent settlement'
      : [owner.pgName, heroArea].filter(Boolean).join(', ') || owner.pgName;
  // Active residents (the live feed is capped at 100 → show "100+").
  // People living here now — moved-out residents stay in the list as history only.
  const livingCount = tenants.filter((t) => !t.moveOutDate).length;
  const residentCount = `${livingCount}${tenants.length >= LIVE_LIST_LIMIT ? '+' : ''}`;
  const anyVacant = (summary?.vacantBeds ?? 0) > 0 || beds.some((b) => b.status === 'vacant');

  // Adding a resident happens on Rooms & Beds, filtered to free beds.
  const handleAddResident = () => {
    if (bedsLoading && beds.length === 0) {
      toast('Loading your rooms… please try again in a moment.');
      return;
    }
    if (beds.length === 0) {
      toast.error('No beds yet. Add your rooms first.');
      router.push(canAddRooms ? '/beds?setup=1' : '/beds');
      return;
    }
    if (!anyVacant) {
      toast.error('All beds are occupied right now. Vacate a bed to add a new resident.');
      return;
    }
    router.push('/beds?status=vacant');
  };

  const quickActions: QuickAction[] = (
    [
      canTenants && { label: 'Add Resident', icon: 'users', tint: 'violet', onClick: handleAddResident },
      canBedsPage && { label: 'Rooms & Beds', icon: 'bed', tint: 'sky', href: '/beds' },
      canRent && { label: 'Bank CSV', icon: 'rupee', tint: 'mint', onClick: () => setShowBankReconciler(true) },
      canPage('/maintenance') && { label: 'Maintenance', icon: 'wrench-orange', tint: 'peach', href: '/maintenance' },
      canRent && { label: 'Send Reminders', icon: 'bell-purple', tint: 'indigo', onClick: () => setShowReminderModal(true) },
      isStaff
        ? canPage('/analytics') && { label: 'View Analytics', icon: 'chart', tint: 'sky', href: '/analytics' }
        : { label: 'View Reports', icon: 'report', tint: 'sky', href: '/reports' },
    ] as Array<QuickAction | false>
  ).filter((a): a is QuickAction => Boolean(a));

  return (
    <div className="space-y-5 text-left">
      {/* Gradient hero greeting card (design ref: owner dashboard). */}
      <HeroHeader
        variant="gradient"
        illustration="hero-owner"
        actionsClassName="hidden sm:flex"
        eyebrow={
          <>
            <ShieldCheck /> {isStaff ? 'Staff' : 'Owner'}
          </>
        }
        title="Welcome back,"
        highlight={heroName}
        meta={
          <span className="flex min-w-0 max-w-full items-start gap-1.5 text-[13px] font-medium leading-snug text-white/85">
            <MapPin className="mt-px h-4 w-4 shrink-0" />
            {/* Wraps (max 2 lines) inside the text column instead of running under the art. */}
            <span className="min-w-0 line-clamp-2 break-words">{heroPlace}</span>
          </span>
        }
      >
        {/* From sm up the pills stay left of the building art; on phones they wrap. */}
        <div className="flex flex-wrap items-center gap-2 sm:max-w-[60%]">
          {canTenants && (
            <HeroAction onClick={handleAddResident}>
              <UserPlus /> Add Resident
            </HeroAction>
          )}
          {canBedsPage && beds.length > 0 && (
            <HeroAction tone="glass" href="/beds">
              <BedDouble /> Rooms &amp; Beds
            </HeroAction>
          )}
          {canRent && (
            <HeroAction tone="glass" onClick={() => setShowBankReconciler(true)}>
              <FileSpreadsheet /> Bank CSV
            </HeroAction>
          )}
        </div>
      </HeroHeader>

      {noResidentAccess && (
        <InfoBanner
          tone="info"
          icon="users"
          title="Resident & rent details are hidden for your account"
          description="You can see the bed inventory. Ask the PG owner to grant the Residents or Rent permission to see residents, dues and payments."
        />
      )}

      {/* Setup prompt: no rooms yet */}
      {beds.length === 0 && !bedsLoading && (
        <InfoBanner
          tone="brand"
          icon="building"
          title="No rooms or beds yet"
          description={
            canAddRooms
              ? 'Add your floors, sharing formats and rents to create your beds. You can add more rooms any time.'
              : 'This PG has no beds set up yet. Ask the PG owner to add rooms.'
          }
          action={
            !canAddRooms ? undefined : (
              <Link href="/beds?setup=1" className="btn-pill w-full sm:w-auto">
                <Layers className="h-4 w-4" />
                <span>Add room / beds</span>
              </Link>
            )
          }
        />
      )}

      {/* Stat row: rooms · beds · residents · this month's collection */}
      <StatsRow
        beds={beds}
        rentRecords={rentRecords}
        summary={summary}
        residentCount={residentCount}
        collectionLabel="This Month"
        inventoryHref={canBedsPage ? '/beds' : undefined}
        residentsHref={canPage('/tenants') ? '/tenants' : undefined}
        restricted={noResidentAccess}
        // "This Month" = this month's collections → the paid beds of this month.
        collectionHref={canBedsPage ? '/beds?status=paid' : undefined}
      />

      {/* Residents asking to join — the full flow lives on /requests */}
      {canJoinRequests && joinRequestCount > 0 && (
        <InfoBanner
          tone="brand"
          icon="user-add"
          className="animate-pop"
          title={`${joinRequestCount} ${joinRequestCount === 1 ? 'resident wants' : 'residents want'} to join`}
          description="Review each request, chat with them and confirm a room."
          action={
            <Link href="/requests" className="btn-pill w-full sm:w-auto">
              <span>Review requests</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      )}

      {/* Overdue unpaid rent across all months */}
      {defaulters.length > 0 && (
        <InfoBanner
          tone="danger"
          icon="alert"
          className="animate-pop"
          title={`${defaulters.length} overdue ${defaulters.length === 1 ? 'payment' : 'payments'}`}
          description={
            <span className="font-mono-numbers">
              {formatCurrency(defaulters.reduce((s, d) => s + d.outstandingPaise, 0) / 100)} outstanding
            </span>
          }
          action={
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              aria-expanded={showDefaulters}
              onClick={() => setShowDefaulters((s) => !s)}
            >
              <span>{showDefaulters ? 'Hide' : 'View'}</span>
              <ChevronDown className={`h-4 w-4 transition-transform ${showDefaulters ? 'rotate-180' : ''}`} />
            </Button>
          }
        >
          {showDefaulters && (
            <ul className="divide-y divide-white/80">
              {defaulters.slice(0, 10).map((d) => {
                // Rent records link to the RESIDENT — find their bed via bed.tenantId.
                const bed = canBedsPage ? beds.find((b) => b.tenantId === d.tenantId) : undefined;
                const rowInner = (
                  <>
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-bold text-ink">
                      {d.tenantName || 'Resident'}{' '}
                      <span className="font-medium text-muted">· {d.bedLabel || ''} · {d.period}</span>
                    </div>
                    <div className="text-xs font-semibold text-danger-ink">
                      {d.daysOverdue} days overdue
                      {d.lateFeePaise > 0 && ` · late fee ${formatCurrency(d.lateFeePaise / 100)}`}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono-numbers text-sm font-extrabold text-danger-ink">
                    {formatCurrency(d.outstandingPaise / 100)}
                  </span>
                  </>
                );
                return (
                  <li key={d.id}>
                    {bed ? (
                      <Link
                        href={`/beds?bed=${encodeURIComponent(bed.id)}`}
                        className="flex items-center justify-between gap-3 px-4 py-3 press hover:bg-white/40"
                      >
                        {rowInner}
                      </Link>
                    ) : (
                      <div className="flex items-center justify-between gap-3 px-4 py-3">{rowInner}</div>
                    )}
                  </li>
                );
              })}
              {defaulters.length > 10 && (
                <li className="px-4 py-2.5 text-xs font-semibold text-danger-ink">+{defaulters.length - 10} more…</li>
              )}
            </ul>
          )}
        </InfoBanner>
      )}

      {/* Deposit refunds owed to residents */}
      {pendingRefunds.length > 0 && (
        <InfoBanner
          tone="info"
          icon="rupee-badge"
          className="animate-pop"
          title={`${pendingRefunds.length} pending deposit ${pendingRefunds.length === 1 ? 'refund' : 'refunds'}`}
        >
          <ul className="divide-y divide-white/80">
            {pendingRefunds.slice(0, 8).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <span className="block truncate text-[13.5px] font-bold text-ink">{r.tenantName || 'Resident'}</span>
                  <span className="font-mono-numbers text-xs font-semibold text-info-ink">
                    {formatCurrency(r.amountPaise / 100)} to refund
                  </span>
                </div>
                {/* PATCH /api/deposits/refunds/[id] needs manage_tenants — rent-only
                    staff see the list but can't mark it (the API would refuse). */}
                {canTenants && (
                  <Button variant="outline" disabled={refundBusyId === r.id} onClick={() => markRefundIssued(r.id)}>
                    Mark Paid Out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </InfoBanner>
      )}

      {/* Overview (occupancy donut + this month's collection) beside Quick Actions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StatsBar
          beds={beds}
          rentRecords={rentRecords}
          restricted={noResidentAccess}
          onRemindAll={canRent ? () => setShowReminderModal(true) : undefined}
          onEmailReminders={canRent ? handleEmailReminders : undefined}
          emailReminding={emailReminding}
          summary={summary}
          periodLabel="This Month"
          bedsHref={canBedsPage ? '/beds' : undefined}
        />
        <QuickActionGrid actions={quickActions} title="Quick Actions" icon="star" columns={3} />
      </div>

      {/* Read-only occupancy snapshot; managing beds happens on /beds */}
      {beds.length > 0 && <OccupancySummary beds={beds} canOpen={canBedsPage} totalBeds={summary?.totalBeds} />}

      <WhatsAppReminderModal
        isOpen={showReminderModal}
        onClose={closeReminders}
        beds={beds}
        tenants={tenants}
        rentRecords={rentRecords}
        pgName={owner.pgName}
        ownerName={owner.name}
        ownerUpi={owner.upiId}
        isStaff={isStaff}
      />

      <BankCsvReconciler
        isOpen={showBankReconciler}
        onClose={closeBankReconciler}
        rentRecords={rentRecords}
      />
    </div>
  );
}
