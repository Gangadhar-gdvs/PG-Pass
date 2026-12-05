'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronRight, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeletons';
import { LoadError } from '@/components/ui/load-error';
import { PageHeader, SectionHeader, FilterChips } from '@/components/ui/dashboard-kit';
import { IconBubble } from '@/components/brand/Icon3D';
import { useAdmin, AdminGate, AdminNoAccess } from '@/components/admin/AdminContext';
import { adminHref } from '@/components/admin/adminHref';
import {
  pgTitle,
  pgStatusOf,
  type PgDirectoryStatus,
  type PlatformStats,
  type SuperAdminPgOverview,
} from '@/components/admin/adminTypes';
import { PlanBadge, planEndText, planOf } from '@/components/admin/PlanBadge';

type StatusFilter = 'all' | PgDirectoryStatus;
const STATUS_FILTERS: StatusFilter[] = ['all', 'active', 'setup', 'suspended'];
const STATUS_LABEL: Record<PgDirectoryStatus, string> = {
  active: 'Active',
  setup: 'Setup pending',
  suspended: 'Suspended',
};

/** `/admin/pgs` — the PG directory: search, status chips with counts, cursor paging. */
export default function AdminPgsPage() {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} what="the PG directory">
      {/* useSearchParams needs a Suspense boundary. */}
      <Suspense fallback={null}>
        <PgDirectory />
      </Suspense>
    </AdminGate>
  );
}

/** `?status=` preset (e.g. from the Overview's "Onboarding & Accounts" row). */
function parseStatus(s: string | null): StatusFilter {
  return STATUS_FILTERS.includes(s as StatusFilter) ? (s as StatusFilter) : 'all';
}

function PgDirectory() {
  // Shared with the desktop header search pill, so typing there filters here.
  const { search, setSearch } = useAdmin();
  // Read the preset from the router (window.location lags behind a client-side
  // <Link> navigation), and follow later URL changes ("adjust state during render").
  const urlStatus = parseStatus(useSearchParams().get('status'));
  const [status, setStatus] = useState<StatusFilter>(urlStatus);
  const [seenUrlStatus, setSeenUrlStatus] = useState<StatusFilter>(urlStatus);
  if (urlStatus !== seenUrlStatus) {
    setSeenUrlStatus(urlStatus);
    setStatus(urlStatus);
  }
  const { data, loading, error, denied, reload } = useAsyncData(
    () => apiGet<PlatformStats>('/api/admin/overview'),
    []
  );
  // Extra pages appended by "Load more" (reset on refresh).
  const [more, setMore] = useState<{ pgs: SuperAdminPgOverview[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // "Now" for plan end dates, read once (no clock reads during render).
  const [now] = useState(() => Date.now());

  if (denied) return <AdminNoAccess what="the PG directory" permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} />;

  const refresh = () => {
    setMore(null);
    reload();
  };

  const allPgs = [...(data?.allPgs ?? []), ...(more?.pgs ?? [])];
  const nextCursor = more ? more.cursor : (data?.nextCursor ?? null);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await apiGet<PlatformStats>(`/api/admin/overview?cursor=${encodeURIComponent(nextCursor)}`);
      setMore((prev) => ({ pgs: [...(prev?.pgs ?? []), ...page.allPgs], cursor: page.nextCursor ?? null }));
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not load more PGs. Please try again.'));
    } finally {
      setLoadingMore(false);
    }
  };

  const q = search.trim().toLowerCase();
  // Null-safe: an owner doc can predate onboarding (no pgName/name/phone).
  const searched = q
    ? allPgs.filter((pg) =>
        [
          pg.owner.pgName,
          pg.owner.name,
          pg.owner.phone,
          pg.owner.email,
          pg.setupPending ? 'setup pending' : '',
          `${planOf(pg.owner, now).label} plan`,
        ]
          .some((v) => typeof v === 'string' && v.toLowerCase().includes(q))
      )
    : allPgs;
  const counts: Record<StatusFilter, number> = { all: searched.length, active: 0, setup: 0, suspended: 0 };
  searched.forEach((pg) => {
    counts[pgStatusOf(pg)]++;
  });
  const visible = status === 'all' ? searched : searched.filter((pg) => pgStatusOf(pg) === status);
  const plusSuffix = nextCursor ? '+' : '';

  return (
    <>
      <PageHeader
        icon="building"
        tint="violet"
        title="PG"
        highlight="Directory"
        subtitle="Every PG on PGPass. Open one to see its beds, residents, rent and staff."
        actions={
          <Button size="md" variant="outline" onClick={refresh} loading={loading && !!data}>
            <RefreshCw className="h-4 w-4" />
            <span>Refresh</span>
          </Button>
        }
      />

      <section className="app-card p-3 sm:p-4" aria-label="PG directory">
        <SectionHeader
          title="PG Directory"
          icon="building"
          className="px-1"
          action={
            <span className="chip shrink-0 font-mono-numbers">
              {q || status !== 'all' ? `${visible.length}/${allPgs.length}` : allPgs.length}
              {plusSuffix}
            </span>
          }
        />
        <SearchInput
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search PG, owner, phone or email..."
          aria-label="Search PG or owner"
        />
        <FilterChips
          className="mt-3 -mx-1 px-1 pb-1"
          value={status}
          onChange={setStatus}
          options={STATUS_FILTERS.map((s) => ({
            value: s,
            label: s === 'all' ? 'All' : STATUS_LABEL[s],
            count: counts[s],
          }))}
        />

        <div className="mt-3">
          {loading && !data ? (
            <ListSkeleton rows={5} />
          ) : error && !data ? (
            <LoadError title="Couldn't load the PG directory" message={error} onRetry={refresh} />
          ) : visible.length === 0 ? (
            <EmptyState
              icon3d="building"
              title={allPgs.length === 0 ? 'No PGs registered yet' : 'No matching PGs'}
              description={
                allPgs.length === 0
                  ? 'PGs appear here as soon as owners sign up.'
                  : nextCursor
                    ? 'Nothing matches in the PGs loaded so far — load more below or try a different search.'
                    : 'Try a different PG name, owner, phone or status.'
              }
              className="py-8"
            />
          ) : (
            <ul className="grid grid-cols-1 gap-1 lg:grid-cols-2 lg:gap-x-3">
              {visible.map((pg) => (
                <li key={pg.owner.id}>
                  <PgRow pg={pg} now={now} />
                </li>
              ))}
            </ul>
          )}

          {/* Cursor pagination over every owner (search/filters apply to loaded PGs). */}
          {nextCursor && data && (
            <div className="pt-3">
              <Button variant="soft" size="full" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load more PGs'}
              </Button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function PgRow({ pg, now }: { pg: SuperAdminPgOverview; now: number }) {
  const status = pgStatusOf(pg);
  const plan = planOf(pg.owner, now);
  // Only worth a line in the list when it needs attention (ends within a week or already ended).
  const planNote = plan.paid && plan.daysLeft !== null && plan.daysLeft <= 7 ? planEndText(plan) : '';
  const contact = [pg.owner.name, pg.owner.phone || pg.owner.email].filter(Boolean).join(' · ');
  return (
    <Link
      href={adminHref(`/pgs/${encodeURIComponent(pg.owner.id)}`)}
      className="flex min-h-[68px] w-full items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-colors hover:bg-lilac press"
    >
      <IconBubble icon="building" tint={status === 'suspended' ? 'rose' : status === 'setup' ? 'slate' : 'violet'} size={42} />
      <div className="min-w-0 flex-1">
        <span className={`block truncate text-[14px] font-bold ${pg.setupPending ? 'text-muted' : 'text-ink'}`}>
          {pgTitle(pg)}
        </span>
        <span className="block truncate text-xs font-medium text-muted">
          {contact || 'Owner has not finished onboarding'}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] font-semibold font-mono-numbers">
          {!pg.setupPending && <PlanBadge plan={plan} className="font-sans" />}
          {planNote && <span className={plan.expired ? 'text-danger-ink' : 'text-warning-ink'}>{planNote}</span>}
          <span className="text-ink-2">
            {pg.totalBeds}/{plan.maxBeds} beds
          </span>
          <span className="text-faint" aria-hidden="true">•</span>
          <span className="text-success-ink">{pg.occupiedBeds} occupied</span>
          <span className="text-faint" aria-hidden="true">•</span>
          <span className="text-ink-2">
            {pg.tenantsCount} resident{pg.tenantsCount === 1 ? '' : 's'}
          </span>
        </span>
      </div>
      <Badge variant={status === 'suspended' ? 'danger' : status === 'setup' ? 'pending' : 'paid'} className="shrink-0">
        {STATUS_LABEL[status]}
      </Badge>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-2/60" aria-hidden="true" />
    </Link>
  );
}
