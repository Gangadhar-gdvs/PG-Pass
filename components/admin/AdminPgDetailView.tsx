'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet, apiPatch } from '@/lib/client/api';
import { errorMessage, formatCurrency, formatDateIN } from '@/lib/utils';
import { config } from '@/lib/config';
import { copyText } from '@/lib/client/clipboard';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { DataTable, type Column } from '@/components/ui/data-table';
import { LoadError } from '@/components/ui/load-error';
import { ListSkeleton, PanelSkeleton, StatGridSkeleton } from '@/components/ui/skeletons';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { PageHeader, SectionCard, SectionHeader, StatTile } from '@/components/ui/dashboard-kit';
import { IconTile } from '@/components/brand/Icon3D';
import { AdminPgFeatures } from './AdminPgFeatures';
import { AdminPgManage } from './AdminPgManage';
import { CopyLinkButton } from './AdminMisc';
import { PlanBadge, planEndText, planOf } from './PlanBadge';
import { useAdmin, AdminGate, AdminNoAccess } from './AdminContext';
import { adminHref, isPathBasedAdmin } from './adminHref';
import { BED_STATUS_STYLE, type AdminPgDetail, type AdminPgResident } from './adminTypes';

const RENT_BADGE: Record<AdminPgResident['rentStatus'], { variant: 'paid' | 'pending' | 'verify' | 'vacant'; label: string }> = {
  paid: { variant: 'paid', label: 'Paid' },
  pending: { variant: 'pending', label: 'Pending' },
  verify: { variant: 'verify', label: 'Verifying' },
  none: { variant: 'vacant', label: 'No bill' },
};

/**
 * `/admin/pgs/[ownerId]` — one PG's full detail and management: profile,
 * beds, residents + this month's rent state, staff, feature flags,
 * act-as-owner edits and suspend/reactivate. Lists load only here
 * (`/api/admin/pg-detail`), never on the overview/directory.
 */
export function AdminPgDetailView({ ownerId }: { ownerId: string }) {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} what="PG details">
      <PgDetail ownerId={ownerId} />
    </AdminGate>
  );
}

function PgDetail({ ownerId }: { ownerId: string }) {
  const { can } = useAdmin();
  const canManage = can(ADMIN_PERMISSIONS.PG_MANAGE);
  const { data, loading, error, denied, reload } = useAsyncData(
    () => apiGet<AdminPgDetail>(`/api/admin/pg-detail?ownerId=${encodeURIComponent(ownerId)}`),
    [ownerId]
  );
  const [askConfirm, confirmDialogEl] = useConfirm();
  const [statusBusy, setStatusBusy] = useState(false);
  // "Now" for the plan end date, read once (no clock reads during render).
  const [now] = useState(() => Date.now());

  const back = { href: adminHref('/pgs'), label: 'Back to PG directory' };

  if (denied) return <AdminNoAccess what="PG details" permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} />;

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading PG details">
        <PageHeader back={back} icon="building" title="PG details" subtitle="Loading PG details…" />
        <PanelSkeleton height="h-40" />
        <StatGridSkeleton count={4} />
        <ListSkeleton rows={4} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <>
        <PageHeader back={back} icon="building" title="PG details" subtitle="PG details" />
        <LoadError title="Couldn't load this PG" message={error} onRetry={reload} />
      </>
    );
  }

  if (!data?.owner) {
    return (
      <>
        <PageHeader back={back} icon="building" title="PG details" subtitle="PG details" />
        <div className="mx-auto max-w-xl py-6">
          <div className="app-card">
            <EmptyState
              icon3d="building"
              title="PG not found"
              description="This PG doesn't exist or was removed. Pick one from the directory."
              action={
                <Link href={back.href} className="btn-soft">
                  Open PG directory
                </Link>
              }
            />
          </div>
        </div>
      </>
    );
  }

  const { owner, summary, beds, residents, staff, history } = data;
  const title = owner.pgName?.trim() || 'Setup pending';
  const suspended = owner.accountStatus === 'suspended';
  const plan = planOf(owner, now);
  const planEnd = planEndText(plan);
  const overBedLimit = summary.totalBeds > plan.maxBeds;

  const toggleAccountStatus = async () => {
    const next = suspended ? 'active' : 'suspended';
    const ok = await askConfirm({
      title: next === 'suspended' ? 'Suspend this account?' : 'Reactivate this account?',
      message:
        next === 'suspended'
          ? 'The owner and their staff will be signed out and blocked until reactivated.'
          : 'The owner will be able to sign in and use PGPass again.',
      confirmLabel: next === 'suspended' ? 'Suspend' : 'Reactivate',
      tone: next === 'suspended' ? 'danger' : 'default',
    });
    if (!ok) return;
    setStatusBusy(true);
    try {
      await apiPatch('/api/admin/accounts', { ownerId: owner.id, accountStatus: next });
      toast.success(next === 'suspended' ? 'Account suspended' : 'Account reactivated');
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not update the account status. Please try again.'));
    } finally {
      setStatusBusy(false);
    }
  };

  // Resident pass links belong to the main app host — on the admin host the
  // current origin would rewrite /t/... into the admin console.
  const handleCopyLink = (token: string | null) => {
    if (!token) return;
    const baseUrl = isPathBasedAdmin() ? window.location.origin : config.app.url;
    void copyText(`${baseUrl}/t/${token}`).then((ok) =>
      ok
        ? toast.success('Resident link copied')
        : toast.error('Could not copy — long-press or select the text to copy it manually')
    );
  };

  // Owners rarely have a single default rent (rent is set per sharing type on
  // beds), so fall back to the PG's bed rent range.
  const bedRents = beds.map((b) => b.monthlyRent).filter((r) => r > 0);
  const rentMin = bedRents.length ? Math.min(...bedRents) : 0;
  const rentMax = bedRents.length ? Math.max(...bedRents) : 0;
  const ownerDefaultRent = owner.monthlyRent || 0;
  const rentLabel = ownerDefaultRent ? 'Default rent' : 'Bed rent';
  const rentValue = ownerDefaultRent
    ? formatCurrency(ownerDefaultRent)
    : rentMin === rentMax
      ? formatCurrency(rentMin)
      : `${formatCurrency(rentMin)} – ${formatCurrency(rentMax)}`;

  const bedCounts = beds.reduce<Record<string, number>>((acc, b) => {
    const k = b.displayStatus in BED_STATUS_STYLE ? b.displayStatus : 'occupied';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});

  const residentColumns: Column<AdminPgResident>[] = [
    {
      key: 'name',
      header: 'Resident',
      sortable: true,
      render: (t) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-bold text-ink">{t.name}</span>
          {t.status === 'moved_out' && <Badge variant="vacant">Moved out</Badge>}
          {t.status === 'current' && t.accountStatus === 'suspended' && <Badge variant="danger">Suspended</Badge>}
        </span>
      ),
    },
    {
      key: 'phoneMasked',
      header: 'Phone',
      render: (t) => <span className="text-muted font-mono-numbers">+91 {t.phoneMasked}</span>,
    },
    {
      key: 'bedLabel',
      header: 'Unit',
      sortable: true,
      render: (t) => <Badge variant="brand">{t.bedLabel || t.roomNumber || 'Bed'}</Badge>,
    },
    {
      key: 'moveInDate',
      header: 'Move-in',
      sortable: true,
      render: (t) => <span className="font-mono-numbers text-ink-2">{formatDateIN(t.moveInDate) || '—'}</span>,
    },
    {
      key: 'monthlyRent',
      header: 'Monthly Rent',
      sortable: true,
      align: 'right',
      render: (t) => <span className="font-bold text-ink font-mono-numbers">{formatCurrency(t.monthlyRent || 0)}</span>,
    },
    {
      key: 'rentStatus',
      header: 'This month',
      sortable: true,
      align: 'center',
      render: (t) =>
        t.status === 'moved_out' ? (
          <span className="text-xs font-medium text-muted">Left {formatDateIN(t.moveOutDate)}</span>
        ) : (
          <Badge variant={RENT_BADGE[t.rentStatus].variant} dot>
            {RENT_BADGE[t.rentStatus].label}
          </Badge>
        ),
    },
    {
      key: 'portalToken',
      header: 'Portal Link',
      align: 'center',
      render: (t) => (
        <CopyLinkButton onClick={() => handleCopyLink(t.portalToken)} disabled={!t.portalToken} className="h-9" />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        back={back}
        icon="building"
        tint="violet"
        title={title}
        subtitle={`${owner.name || 'Owner'} · PG details`}
        actions={
          <Button size="md" variant="outline" onClick={reload} loading={loading}>
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
        }
      />

      {/* PG header */}
      <section className="app-card p-4 sm:p-5" aria-label="PG profile">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="flex min-w-0 items-start gap-3.5">
            <IconTile icon="building" tint="violet" size={44} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-[-0.02em] text-ink sm:text-xl">{title}</h1>
                {data.setupPending && <Badge variant="pending">Setup pending</Badge>}
                <Badge variant="neutral" className="font-mono">
                  ID: {owner.id.slice(0, 8)}
                </Badge>
                <Badge variant={suspended ? 'danger' : 'paid'} dot>
                  {suspended ? 'Suspended' : 'Active'}
                </Badge>
                {!data.setupPending && <PlanBadge plan={plan} />}
              </div>
              <p className="mt-1 text-[13px] font-medium leading-relaxed text-ink-2">
                Owner: {owner.name || '—'} · Phone: <span className="font-mono-numbers">{owner.phone || '—'}</span>
                {owner.email ? ` · ${owner.email}` : ''} · UPI: {owner.upiId || 'None'}
              </p>
              {owner.pgAddress && <p className="mt-0.5 text-xs font-medium text-muted">{owner.pgAddress}</p>}
            </div>
          </div>

          {canManage && (
            <Button
              size="md"
              variant={suspended ? 'success' : 'destructive'}
              onClick={toggleAccountStatus}
              loading={statusBusy}
              className="shrink-0 self-start"
            >
              {suspended ? 'Reactivate PG' : 'Suspend Account'}
            </Button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:max-w-2xl sm:grid-cols-3">
          <div className="well px-3.5 py-2.5">
            <span className="block text-xs font-semibold text-muted">{rentLabel}</span>
            <span className="block text-base font-extrabold text-ink font-mono-numbers">{rentValue}</span>
          </div>
          <div className="well px-3.5 py-2.5">
            <span className="block text-xs font-semibold text-muted">Occupied / units</span>
            <span className="block text-base font-extrabold text-success-ink font-mono-numbers">
              {summary.occupiedBeds} / {summary.totalBeds}
            </span>
          </div>
          <div className="well col-span-2 px-3.5 py-2.5 sm:col-span-1" aria-label="Subscription plan">
            <span className="block text-xs font-semibold text-muted">Plan</span>
            <span className="block text-base font-extrabold text-ink">
              {plan.label}
              <span className={`ml-1.5 text-xs font-semibold ${overBedLimit ? 'text-danger-ink' : 'text-muted'} font-mono-numbers`}>
                {summary.totalBeds} of {plan.maxBeds} beds
              </span>
            </span>
            {planEnd && (
              <span
                className={`block text-xs font-semibold ${
                  plan.expired ? 'text-danger-ink' : plan.daysLeft !== null && plan.daysLeft <= 7 ? 'text-warning-ink' : 'text-muted'
                }`}
              >
                {planEnd}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* This month at a glance */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 stagger">
        <StatTile icon="bed" tint="mint" label="Vacant beds" value={summary.vacantBeds} caption={`of ${summary.totalBeds} beds`} />
        <StatTile
          icon="users"
          tint="sky"
          label="Current residents"
          value={summary.currentResidents}
          caption={summary.movedOutResidents ? `${summary.movedOutResidents} moved out` : undefined}
        />
        <StatTile
          icon="rupee"
          tint="violet"
          label="Collected this month"
          value={formatCurrency(summary.totalCollected)}
          caption={`${summary.paidBeds} paid`}
        />
        <StatTile
          icon="alert"
          tint="peach"
          label="Pending this month"
          value={formatCurrency(summary.totalPending)}
          caption={`${summary.pendingBeds} unpaid`}
        />
      </div>

      {/* Bed occupancy matrix — resident-held beds show this month's rent state */}
      <SectionCard
        title="Bed occupancy"
        icon="bed"
        action={<span className="chip shrink-0 font-mono-numbers">{summary.totalBeds} total beds</span>}
      >
        {data.bedsCapped && (
          <p className="mb-3 text-xs font-semibold text-info-ink">
            Showing the first 500 beds for this PG (admin detail is windowed).
          </p>
        )}
        {beds.length === 0 ? (
          <EmptyState icon3d="bed" title="No beds yet" description="This owner hasn't added any beds." className="py-6" />
        ) : (
          <>
            <ul className="flex flex-wrap gap-1.5" aria-label="Beds">
              {beds.map((bed) => {
                const s = BED_STATUS_STYLE[bed.displayStatus] ?? BED_STATUS_STYLE.occupied;
                const who = bed.displayStatus === 'vacant' ? 'Vacant' : bed.tenantName || s.label;
                return (
                  <li
                    key={bed.id}
                    title={`Bed ${bed.bedLabel}: ${who} (${s.label})`}
                    aria-label={`Bed ${bed.bedLabel}: ${s.label}`}
                    className={`grid h-7 w-7 cursor-default select-none place-items-center rounded-lg text-[10.5px] font-bold ring-1 ring-inset font-mono-numbers ${s.cls}`}
                  >
                    {bed.bedLabel.slice(-1)}
                  </li>
                );
              })}
            </ul>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
              {Object.entries(BED_STATUS_STYLE)
                .filter(([k]) => bedCounts[k])
                .map(([k, s]) => (
                  <span key={k} className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} aria-hidden="true" />
                    {s.label}
                    <span className="text-muted font-mono-numbers">{bedCounts[k]}</span>
                  </span>
                ))}
            </div>
          </>
        )}
      </SectionCard>

      {/* Residents */}
      <section aria-label="Residents of this PG">
        <SectionHeader
          title={`Residents (${summary.currentResidents} current)`}
          icon="users"
          className="px-1"
          action={
            <Link href={adminHref('/residents')} className="shrink-0 text-[13px] font-bold text-brand-700">
              Search all residents
            </Link>
          }
        />
        {/* Phones get their own list: DataTable's stacked rows are disabled
            <button>s, which would swallow taps on the nested Copy URL button. */}
        <div className="app-card p-2 sm:hidden">
          {residents.length === 0 ? (
            <EmptyState icon3d="users" title="No residents yet" description="No residents are registered in this PG." className="py-8" />
          ) : (
            <div className="divide-y divide-line">
              {residents.map((t) => (
                <div key={t.id} className="flex items-center gap-3 px-2 py-3">
                  <Avatar name={t.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[14px] font-bold text-ink">{t.name}</span>
                      {t.status === 'moved_out' ? (
                        <Badge variant="vacant">Moved out</Badge>
                      ) : (
                        <Badge variant={RENT_BADGE[t.rentStatus].variant}>{RENT_BADGE[t.rentStatus].label}</Badge>
                      )}
                    </div>
                    <div className="truncate text-xs font-medium text-muted">
                      <span className="font-mono-numbers">+91 {t.phoneMasked}</span> · {t.bedLabel || t.roomNumber || 'Bed'}
                      {t.moveInDate ? ` · since ${formatDateIN(t.moveInDate)}` : ''}
                    </div>
                    <div className="text-[13px] font-bold text-ink font-mono-numbers">
                      {formatCurrency(t.monthlyRent || 0)}
                      <span className="text-xs font-medium text-muted"> /month</span>
                    </div>
                  </div>
                  <CopyLinkButton onClick={() => handleCopyLink(t.portalToken)} disabled={!t.portalToken} className="h-11" />
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="hidden sm:block">
          <DataTable
            columns={residentColumns}
            data={residents}
            keyExtractor={(t) => t.id}
            emptyText="No residents are registered in this PG."
          />
        </div>
      </section>

      {/* Per-PG feature access control (admin, server-enforced) */}
      {canManage && <AdminPgFeatures ownerId={owner.id} />}

      {/* Owner settings (act-as-owner), staff and history */}
      <AdminPgManage owner={owner} staff={staff} history={history} canManage={canManage} onChanged={reload} />

      {confirmDialogEl}
    </>
  );
}
