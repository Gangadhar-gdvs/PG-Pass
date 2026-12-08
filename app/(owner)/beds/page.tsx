'use client';

import React, { use, useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Plus } from 'lucide-react';
import type { Bed, BedStatus } from '@/types';
import { useOwnerSession } from '@/hooks/useOwner';
import { canAccessPage, hasAnyPermission } from '@/lib/constants/navAccess';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import { isOwed } from '@/lib/client/rentStatus';
import { formatCurrency } from '@/lib/utils';
import { InfoBanner, PageHeader, StatTile } from '@/components/ui/dashboard-kit';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { NoAccess } from '@/components/ui/load-error';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { CardListSkeleton, HeaderSkeleton, StatGridSkeleton } from '@/components/ui/skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { BedGrid, type BedStatusFilter } from '@/components/owner/BedGrid';
import { computeDashboardStats } from '@/components/owner/StatsBar';
import { AddTenantModal } from '@/components/owner/AddTenantModal';
import { CheckInGuestModal } from '@/components/owner/CheckInGuestModal';
import { OwnerDataError } from '@/components/owner/OwnerDataError';
import { useCurrentPeriod, useOwnerData } from '@/components/owner/useOwnerData';
import { PeriodPicker } from '@/components/owner/beds/PeriodPicker';
import { BedDetailDrawer, type BedPermissions } from '@/components/owner/beds/BedDetailDrawer';
import { useBedRentActions, type BedRentEvent } from '@/components/owner/beds/useBedRentActions';
import { labelPeriod, occupancyKind } from '@/components/owner/beds/bedStatus';
import { LIVE_LIST_LIMIT } from '@/lib/constants/limits';

// The 4-step wizard is only opened to add rooms — load it on demand.
const PropertySetupWizard = dynamic(
  () => import('@/components/owner/PropertySetupWizard').then((m) => m.PropertySetupWizard),
  { loading: () => <Skeleton className="h-96 w-full rounded-3xl" /> }
);

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

/** Query params Home links here with: `?bed=<id>`, `?status=vacant`, `?setup=1`. */
const DEEP_LINK_PARAMS = ['bed', 'status', 'setup'] as const;
const STATUS_FILTERS: BedStatusFilter[] = ['pending', 'verify', 'paid', 'vacant', 'maintenance'];

const firstValue = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Drawer target + optimistic state until the live listeners catch up. */
interface DrawerState {
  bedId: string;
  /** Shown if the bed isn't in the live window (yet). */
  fallback?: Bed;
  /** Just marked paid (true) / reversed (false) — wins until the record updates. */
  paid?: boolean;
  /** Status we just set, applied only while the live bed still shows `whileLive`. */
  statusOverride?: { status: BedStatus; whileLive: BedStatus };
}

function BedsSkeleton() {
  return (
    <div className="space-y-5" role="status">
      <span className="sr-only">Loading your rooms and beds…</span>
      <HeaderSkeleton />
      <Skeleton className="h-14 w-full rounded-full" />
      <StatGridSkeleton count={4} />
      <CardListSkeleton rows={4} height="h-40" cols={2} />
    </div>
  );
}

export default function RoomsAndBedsPage({ searchParams }: { searchParams: SearchParams }) {
  const params = use(searchParams);
  const { role, permissions } = useOwnerSession();
  // Staff reach this page with Manage beds, Manage residents or Collect rent
  // (the menus hide it otherwise; this covers a typed URL).
  if (!canAccessPage('/beds', role, permissions)) {
    return <NoAccess what="rooms and beds" isOwner={role !== 'staff'} />;
  }
  return <RoomsAndBeds params={params} />;
}

function RoomsAndBeds({ params }: { params: Awaited<SearchParams> }) {
  const { role, permissions, phoneNumber } = useOwnerSession();
  const isStaff = role === 'staff';
  const perms: BedPermissions = {
    canTenants: hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.MANAGE_TENANTS]),
    canRent: hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.COLLECT_RENT]),
    canBeds: hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.MANAGE_BEDS]),
    canGuests: hasAnyPermission(role, permissions, [STAFF_PERMISSIONS.MANAGE_GUESTS]),
    // Removing beds and reversing payments are owner-only in the API.
    isOwner: !isStaff,
  };
  // Adding rooms only writes beds (the wizard never re-saves the profile in add
  // mode), so the owner and staff with Manage beds can do it.
  const canAddRooms = perms.canBeds;

  const currentPeriod = useCurrentPeriod();
  const [selectedPeriod, setSelectedPeriod] = useState(currentPeriod);
  const {
    ownerId,
    owner,
    setOwner,
    loadingOwner,
    beds,
    bedsLoading,
    tenants,
    rentRecords,
    summary,
    noResidentAccess,
    loadFailed,
    serverOnlyFailure,
  } = useOwnerData(selectedPeriod);

  // Deep links from Home, read once.
  const [initialStatus] = useState<BedStatusFilter>(() => {
    const s = firstValue(params.status) as BedStatusFilter | undefined;
    return s && STATUS_FILTERS.includes(s) ? s : 'all';
  });
  const [showSetup, setShowSetup] = useState(() => firstValue(params.setup) === '1' && canAddRooms);
  const [drawer, setDrawer] = useState<DrawerState | null>(() => {
    const id = firstValue(params.bed);
    return id ? { bedId: id } : null;
  });
  // Drop the consumed deep-link params so a refresh doesn't reopen them (the
  // account-slot param, if any, is kept).
  useEffect(() => {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of DEEP_LINK_PARAMS) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const [addBed, setAddBed] = useState<Bed | null>(null);
  const [guestBed, setGuestBed] = useState<Bed | null>(null);
  const [askConfirm, confirmDialog] = useConfirm();

  // Stable callbacks: the drawer re-runs its focus effect when onClose changes.
  const closeDrawer = useCallback(() => setDrawer(null), []);
  const openBed = useCallback((bed: Bed) => setDrawer({ bedId: bed.id, fallback: bed }), []);
  const onRentEvent = useCallback((e: BedRentEvent) => {
    setDrawer((d) => {
      if (d?.bedId !== e.bed.id) return d;
      if (e.type === 'vacated') return null;
      return { ...d, paid: e.type === 'paid' };
    });
  }, []);
  const onStatusChanged = useCallback((bed: Bed, status: BedStatus) => {
    setDrawer((d) => (d?.bedId === bed.id ? { ...d, statusOverride: { status, whileLive: bed.status } } : d));
  }, []);
  const onAddResident = useCallback((bed: Bed) => {
    setDrawer(null);
    setAddBed(bed);
  }, []);
  const onCheckInGuest = useCallback((bed: Bed) => {
    setDrawer(null);
    setGuestBed(bed);
  }, []);
  const closeAdd = useCallback(() => setAddBed(null), []);
  const closeGuest = useCallback(() => setGuestBed(null), []);

  const rent = useBedRentActions({ pgName: owner?.pgName ?? '', isStaff, onEvent: onRentEvent });

  if (loadingOwner) return <BedsSkeleton />;
  if (loadFailed) return <OwnerDataError title="Couldn’t load your rooms and beds" serverOnly={serverOnlyFailure} />;

  if (!owner) {
    // No PG profile yet — first-time setup runs on Home.
    return (
      <div className="py-6">
        <div className="app-card">
          <EmptyState
            illustration="clipboard"
            title="Let’s set up your PG first"
            description="Add your PG details and rooms on the Home screen. Your beds will show up here."
            action={
              <Link href="/dashboard" className="btn-pill">
                Go to Home
              </Link>
            }
          />
        </div>
      </div>
    );
  }

  if (showSetup && canAddRooms) {
    return (
      <div className="space-y-5 text-left">
        <PageHeader
          icon="building"
          tint="violet"
          title="Add room / beds"
          subtitle={`Add floors, rooms and rents for ${owner.pgName}. Beds you already have stay as they are.`}
          actions={
            <Button variant="outline" onClick={() => setShowSetup(false)}>
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Rooms &amp; Beds</span>
            </Button>
          }
        />
        <PropertySetupWizard
          initialOwnerPhone={phoneNumber || owner.phone || ''}
          existingOwner={owner}
          existingBeds={beds}
          onCancel={() => setShowSetup(false)}
          onComplete={(updated) => {
            // The wizard toasts what it added; the live beds listener shows the
            // new beds as soon as they're written.
            setOwner(updated);
            setShowSetup(false);
          }}
        />
      </div>
    );
  }

  // ---------------- Derived (presentation only) ----------------
  const isCurrentPeriod = selectedPeriod === currentPeriod;
  const periodLabel = isCurrentPeriod ? 'This Month' : labelPeriod(selectedPeriod);
  const stats = computeDashboardStats(beds, rentRecords, summary);
  // Occupancy from the live window when it holds every bed (keeps maintenance
  // beds out of "occupied"); the server summary when the window is capped.
  const windowed = (summary?.totalBeds ?? 0) > beds.length;
  const totalBeds = windowed ? stats.totalBeds : beds.length;
  const occupied = windowed
    ? stats.occupiedBeds
    : beds.filter((b) => ['occupied', 'guest'].includes(occupancyKind(b))).length;
  const vacant = windowed ? stats.vacantBeds : beds.filter((b) => b.status === 'vacant').length;
  const maintenance = beds.filter((b) => b.status === 'maintenance').length;
  const roomCount = new Set(beds.map((b) => `${b.propertyId ?? ''}|${b.floor}|${b.roomNumber}`)).size;
  const bulkPendingCount = rentRecords.filter((r) => isOwed(r) && r.id && !r.id.startsWith('temp_')).length;

  // The drawer shows the LIVE bed (falls back to the tapped copy) plus any
  // optimistic status we just set; its record/resident resolve via tenantId.
  const liveBed = drawer ? beds.find((b) => b.id === drawer.bedId) ?? drawer.fallback ?? null : null;
  const drawerBed =
    liveBed && drawer?.statusOverride && liveBed.status === drawer.statusOverride.whileLive
      ? { ...liveBed, status: drawer.statusOverride.status }
      : liveBed;
  const drawerRecord = drawerBed?.tenantId
    ? rentRecords.find((r) => r.tenantId === drawerBed.tenantId) ?? null
    : null;
  const drawerTenant = drawerBed?.tenantId ? tenants.find((t) => t.id === drawerBed.tenantId) ?? null : null;

  return (
    <div className="space-y-5 text-left">
      {confirmDialog}
      <PageHeader
        icon="bed"
        tint="sky"
        title="Rooms & Beds"
        subtitle={`${owner.pgName} · ${roomCount}${windowed ? '+' : ''} rooms · ${totalBeds} beds`}
        actions={
          canAddRooms && beds.length > 0 ? (
            <Button onClick={() => setShowSetup(true)}>
              <Plus className="h-4 w-4" />
              <span>Add room / beds</span>
            </Button>
          ) : undefined
        }
      />

      {noResidentAccess && (
        <InfoBanner
          tone="info"
          icon="users"
          title="Resident & rent details are hidden for your account"
          description="You can see the bed inventory. Ask the PG owner to grant the Residents or Rent permission to see residents, dues and payments."
        />
      )}

      {beds.length >= LIVE_LIST_LIMIT && (
        <InfoBanner
          tone="brand"
          title={`Showing the first ${LIVE_LIST_LIMIT} beds`}
          description="This PG has more beds than one screen can show live. Pick a single property in the switcher to see all of its beds."
        />
      )}

      <PeriodPicker value={selectedPeriod} current={currentPeriod} onChange={setSelectedPeriod} />

      {/* Month at a glance */}
      <div className="stagger grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon="bed"
          tint="sky"
          label="Occupied"
          value={`${occupied}/${totalBeds}`}
          caption={totalBeds ? `${Math.round((occupied / totalBeds) * 100)}% full` : undefined}
        />
        <StatTile
          icon="house"
          tint="slate"
          label="Vacant"
          value={vacant}
          caption={maintenance ? `${maintenance} under maintenance` : undefined}
        />
        <StatTile
          icon="rupee"
          tint="mint"
          label="Collected"
          value={noResidentAccess ? '—' : formatCurrency(stats.totalCollected)}
          caption={noResidentAccess ? 'Hidden' : `${stats.paidCount} paid`}
        />
        <StatTile
          icon="alert"
          tint="peach"
          label="Due"
          value={noResidentAccess ? '—' : formatCurrency(stats.totalPending)}
          caption={noResidentAccess ? 'Hidden' : `${stats.pendingCount} due`}
        />
      </div>

      {/* Confirm every owed bill of the selected month at once */}
      {perms.canRent && bulkPendingCount >= 2 && (
        <InfoBanner
          tone="warning"
          icon="calendar-clock"
          className="animate-pop"
          title={`${bulkPendingCount} payments pending ${isCurrentPeriod ? 'this month' : `for ${periodLabel}`}`}
          action={
            <Button
              variant="success"
              className="w-full sm:w-auto"
              disabled={rent.busy}
              onClick={async () => {
                // Many receipts in one tap — and only the owner can reverse a
                // payment — so confirm first (AGENTS §9).
                const ok = await askConfirm({
                  title: `Mark ${bulkPendingCount} bills as paid?`,
                  message: `This records full payment and issues receipts for ${bulkPendingCount} residents (${
                    isCurrentPeriod ? 'this month' : periodLabel
                  }). Only do this once the money is received — only the owner can reverse a payment.`,
                  confirmLabel: 'Mark all paid',
                  tone: 'default',
                });
                if (ok) rent.bulkConfirm(rentRecords);
              }}
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>Mark All Paid</span>
            </Button>
          }
        />
      )}

      {/* Large PG: the live grid is a bounded window; totals above are whole-PG. */}
      {windowed && summary && (
        <InfoBanner
          tone="info"
          icon="building"
          title={`Showing the most recent ${beds.length} of ${summary.totalBeds} beds`}
          description="Occupancy above covers your entire PG; rent totals cover the beds loaded here. Use search and the filters to find a specific bed."
        />
      )}

      {bedsLoading && beds.length === 0 ? (
        <CardListSkeleton rows={4} height="h-40" cols={2} />
      ) : (
        <BedGrid
          beds={beds}
          rentRecords={rentRecords}
          rentHidden={noResidentAccess}
          ownerName={owner.name}
          pgName={owner.pgName}
          ownerUpi={owner.upiId}
          initialStatus={initialStatus}
          canAssign={perms.canTenants}
          canCollect={perms.canRent}
          onAddTenant={(bed) => setAddBed(bed)}
          onMarkPaid={(bed, rec) => rent.markPaid(bed, rec)}
          onVerifyProof={rent.openProof}
          onVacate={rent.requestVacate}
          onSelectBed={openBed}
          onConfigureRooms={canAddRooms ? () => setShowSetup(true) : undefined}
        />
      )}

      <BedDetailDrawer
        bed={drawerBed}
        record={drawerRecord}
        tenant={drawerTenant}
        paidOverride={drawer?.paid === true}
        beds={beds}
        pgName={owner.pgName}
        perms={perms}
        rent={rent}
        onClose={closeDrawer}
        onAddResident={onAddResident}
        onCheckInGuest={onCheckInGuest}
        onStatusChanged={onStatusChanged}
        onDeleted={closeDrawer}
      />

      {addBed && (
        <AddTenantModal
          bed={addBed}
          ownerId={ownerId}
          isOpen
          onClose={closeAdd}
          onSuccess={() => {
            // Open the new resident's bed so the owner can record a payment,
            // share the pass link or vacate right away. Show it occupied until
            // the live listener confirms.
            setDrawer({
              bedId: addBed.id,
              fallback: { ...addBed, status: 'occupied' },
              statusOverride: { status: 'occupied', whileLive: 'vacant' },
            });
            setAddBed(null);
          }}
        />
      )}

      {guestBed && (
        <CheckInGuestModal bed={guestBed} isOpen onClose={closeGuest} onSuccess={closeGuest} />
      )}

      {rent.dialogs}
    </div>
  );
}
