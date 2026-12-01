'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet, apiPost } from '@/lib/client/api';
import { errorMessage, formatDateIN } from '@/lib/utils';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/input';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeletons';
import { LoadError } from '@/components/ui/load-error';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { PageHeader, SectionHeader, FilterChips, InfoBanner } from '@/components/ui/dashboard-kit';
import { useAdmin, AdminGate, AdminNoAccess } from '@/components/admin/AdminContext';
import { adminHref } from '@/components/admin/adminHref';
import type {
  AdminResidentRow,
  AdminResidentsPage,
  AdminResidentStatusFilter,
} from '@/components/admin/adminTypes';

const STATUS_OPTIONS: { value: AdminResidentStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'current', label: 'Current' },
  { value: 'moved_out', label: 'Moved out' },
  { value: 'deleted', label: 'Deleted' },
];

const STATUS_BADGE: Record<AdminResidentRow['status'], { variant: 'paid' | 'vacant' | 'danger'; label: string }> = {
  current: { variant: 'paid', label: 'Current' },
  moved_out: { variant: 'vacant', label: 'Moved out' },
  deleted: { variant: 'danger', label: 'Deleted' },
};

/** `/admin/residents` — residents across every PG, searchable by name or mobile number. */
export default function AdminResidentsPage() {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} what="platform residents">
      <ResidentsDirectory />
    </AdminGate>
  );
}

/** Client-side mirror of the server's query rules, so obvious typos never hit the API. */
function validateQuery(raw: string): string | null {
  const q = raw.trim();
  if (!q) return null;
  if (/^[+\d\s()-]+$/.test(q)) {
    let digits = q.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits.length === 10 ? null : 'Enter the full 10-digit mobile number to search by phone.';
  }
  return q.length < 2 ? 'Type at least 2 letters of the name.' : null;
}

function ResidentsDirectory() {
  const { can } = useAdmin();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [status, setStatus] = useState<AdminResidentStatusFilter>('all');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateQuery(input);
    setInputError(problem);
    if (!problem) setQuery(input.trim());
  };

  const clear = () => {
    setInput('');
    setQuery('');
    setInputError(null);
  };

  return (
    <>
      <PageHeader
        icon="users"
        tint="sky"
        title="Residents"
        subtitle="Residents across every PG — search by name or 10-digit mobile number."
      />

      <section className="app-card p-3 sm:p-4" aria-label="Resident search">
        <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-start" role="search">
          <div className="min-w-0 flex-1">
            <SearchInput
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder="Name (e.g. Riya) or mobile (e.g. 9876543210)"
              aria-label="Search residents by name or mobile number"
              aria-invalid={!!inputError}
              aria-describedby="resident-search-help"
              inputMode="search"
              maxLength={80}
            />
            <p
              id="resident-search-help"
              className={`mt-1.5 px-2 text-[12px] font-medium ${inputError ? 'text-danger-ink' : 'text-muted'}`}
              role={inputError ? 'alert' : undefined}
            >
              {inputError || 'Names match from the start of the name. Phone numbers must be exact.'}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button type="submit" size="lg" className="flex-1 sm:flex-none">
              <Search className="h-4 w-4" />
              <span>Search</span>
            </Button>
            {(query || input) && (
              <Button type="button" variant="outline" size="lg" onClick={clear} aria-label="Clear search">
                <X className="h-4 w-4" />
                <span className="sm:hidden">Clear</span>
              </Button>
            )}
          </div>
        </form>
        <FilterChips
          className="mt-3 -mx-1 px-1 pb-1"
          value={status}
          onChange={setStatus}
          options={STATUS_OPTIONS}
        />
      </section>

      {/* Remounts per search so paging / row state never leaks between searches. */}
      <ResidentResults
        key={`${query}|${status}`}
        query={query}
        status={status}
        canManage={can(ADMIN_PERMISSIONS.PG_MANAGE)}
      />
    </>
  );
}

function ResidentResults({
  query,
  status,
  canManage,
}: {
  query: string;
  status: AdminResidentStatusFilter;
  canManage: boolean;
}) {
  const url = (cursor?: string) => {
    const sp = new URLSearchParams({ status, pageSize: '30' });
    if (query) sp.set('q', query);
    if (cursor) sp.set('cursor', cursor);
    return `/api/admin/residents?${sp.toString()}`;
  };
  const { data, loading, error, denied, reload } = useAsyncData(() => apiGet<AdminResidentsPage>(url()), [query, status]);
  const [extra, setExtra] = useState<{ rows: AdminResidentRow[]; cursor: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Optimistic account-status changes after a suspend / reactivate.
  const [accountOverride, setAccountOverride] = useState<Record<string, 'active' | 'suspended'>>({});
  const [target, setTarget] = useState<AdminResidentRow | null>(null);
  const [busy, setBusy] = useState(false);

  if (denied) return <AdminNoAccess what="platform residents" permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} />;
  if (loading && !data) return <ListSkeleton rows={6} />;
  if (error && !data) return <LoadError title="Couldn't load residents" message={error} onRetry={reload} />;
  if (!data) return null;

  const rows = [...data.residents, ...(extra?.rows ?? [])].map((r) => ({
    ...r,
    accountStatus: accountOverride[r.id] ?? r.accountStatus,
  }));
  const nextCursor = extra ? extra.cursor : data.nextCursor;

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await apiGet<AdminResidentsPage>(url(nextCursor));
      setExtra((prev) => ({ rows: [...(prev?.rows ?? []), ...page.residents], cursor: page.nextCursor }));
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not load more residents. Please try again.'));
    } finally {
      setLoadingMore(false);
    }
  };

  const suspending = target?.accountStatus !== 'suspended';
  const confirmAccountChange = async (reason: string) => {
    if (!target) return;
    if (reason.trim().length < 3) {
      toast.error('Please add a short reason (at least 3 characters).');
      return;
    }
    setBusy(true);
    try {
      await apiPost('/api/admin/accounts', {
        targetType: 'tenant',
        targetId: target.id,
        action: suspending ? 'suspend' : 'reactivate',
        reason: reason.trim(),
      });
      setAccountOverride((o) => ({ ...o, [target.id]: suspending ? 'suspended' : 'active' }));
      toast.success(suspending ? `${target.name}'s access is suspended` : `${target.name}'s access is restored`);
      setTarget(null);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not update this resident. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const heading =
    data.mode === 'phone' ? 'Mobile number matches' : data.mode === 'name' ? `Names starting with “${query}”` : 'All residents';

  return (
    <section aria-label="Residents">
      <SectionHeader
        title={heading}
        icon="users"
        className="px-1"
        action={
          <span className="chip shrink-0 font-mono-numbers">
            {rows.length}
            {nextCursor || data.truncated ? '+' : ''}
          </span>
        }
      />

      {data.truncated && (
        <InfoBanner
          tone="info"
          className="mb-3"
          title="Showing the first 50 matches"
          description="Type more of the name (or the full mobile number) to narrow it down."
        />
      )}

      <div className="app-card px-3 sm:px-5">
        {rows.length === 0 ? (
          <EmptyState
            icon3d="users"
            title={query ? 'No residents match' : nextCursor ? 'None in this batch' : 'No residents here yet'}
            description={
              query
                ? 'Check the spelling or the number, or try another status.'
                : nextCursor
                  ? 'Nothing matched in the residents checked so far — keep looking below.'
                  : 'Residents appear here once owners add them.'
            }
            className="py-8"
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <ResidentRow key={r.id} r={r} canManage={canManage} onAccount={() => setTarget(r)} />
            ))}
          </ul>
        )}
      </div>

      {nextCursor && (
        <div className="pt-3">
          <Button variant="soft" size="full" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading…' : rows.length === 0 ? 'Keep looking' : 'Load more residents'}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={!!target}
        title={suspending ? `Suspend ${target?.name ?? 'this resident'}?` : `Reactivate ${target?.name ?? 'this resident'}?`}
        message={
          suspending
            ? 'Their resident pass links stop working right away. You can reactivate them later.'
            : 'They will be able to use their resident account again. Old pass links stay revoked.'
        }
        confirmLabel={suspending ? 'Suspend' : 'Reactivate'}
        tone={suspending ? 'danger' : 'default'}
        reasonLabel="Reason (kept in the audit log)"
        reasonPlaceholder={suspending ? 'e.g. Owner reported misuse' : 'e.g. Issue resolved'}
        busy={busy}
        onConfirm={(reason) => void confirmAccountChange(reason)}
        onCancel={() => {
          if (!busy) setTarget(null);
        }}
      />
    </section>
  );
}

function ResidentRow({ r, canManage, onAccount }: { r: AdminResidentRow; canManage: boolean; onAccount: () => void }) {
  const badge = STATUS_BADGE[r.status];
  const suspended = r.accountStatus === 'suspended';
  const unit = [r.roomNumber && `Room ${r.roomNumber}`, r.bedLabel && `Bed ${r.bedLabel}`].filter(Boolean).join(' · ');
  const pgLabel = r.pgName || 'PG setup pending';
  return (
    <li className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Avatar name={r.name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[14.5px] font-bold text-ink">{r.name}</span>
            <Badge variant={badge.variant} dot>
              {badge.label}
            </Badge>
            <Badge variant={suspended ? 'danger' : 'neutral'}>{suspended ? 'Account suspended' : 'Account active'}</Badge>
          </div>
          <div className="mt-0.5 truncate text-[12.5px] font-semibold text-ink-2">
            {pgLabel}
            {r.propertyName ? ` · ${r.propertyName}` : ''}
          </div>
          <div className="truncate text-xs font-medium text-muted">
            <span className="font-mono-numbers">+91 {r.phoneMasked}</span>
            {unit ? ` · ${unit}` : ''}
          </div>
          <div className="text-xs font-medium text-muted font-mono-numbers">
            {r.moveInDate ? `Moved in ${formatDateIN(r.moveInDate)}` : 'Move-in date not set'}
            {r.moveOutDate ? ` · Left ${formatDateIN(r.moveOutDate)}` : ''}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pl-[52px] sm:pl-0">
        {r.ownerId && (
          <Link
            href={adminHref(`/pgs/${encodeURIComponent(r.ownerId)}`)}
            className="btn-soft !h-11 !px-4 !text-[13px]"
            aria-label={`Open ${pgLabel}`}
          >
            Open PG
          </Link>
        )}
        {/* Only a current stay has an account to act on (move-out already suspends it). */}
        {canManage && r.status === 'current' && (
          <Button size="md" variant={suspended ? 'success' : 'outline'} onClick={onAccount}>
            {suspended ? 'Reactivate' : 'Suspend'}
          </Button>
        )}
      </div>
    </li>
  );
}
