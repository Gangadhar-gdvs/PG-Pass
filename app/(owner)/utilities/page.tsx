'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOwnerSession } from '@/hooks/useOwner';
import { useBeds } from '@/hooks/useBeds';
import { OwnerOnlyGuard } from '@/components/owner/OwnerOnlyGuard';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton, StatGridSkeleton } from '@/components/ui/skeletons';
import {
  ActivityRow,
  FilterChips,
  InfoBanner,
  PageHeader,
  SectionCard,
  StatTile,
} from '@/components/ui/dashboard-kit';
import { errorMessage } from '@/lib/utils';
import { apiGet } from '@/lib/client/api';
import {
  UTILITY_RULE_LABELS,
  UTILITY_TYPE_LABELS,
  formatPeriodLabel,
  rupeeText,
  shiftPeriod,
} from '@/lib/utilitySplit';
import { istTodayIso } from '@/lib/assets';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import type { UtilityBill, UtilityBillStatus } from '@/types';
import {
  TYPE_VISUAL,
  STATUS_META,
  NewBillDrawer,
  BillDetailDrawer,
} from '@/components/owner/utilities/UtilityDrawers';

/* ---------------- Page ---------------- */

function UtilitiesView() {
  const { ownerId, properties, selectedPropertyId } = useOwnerSession();
  const propertyFilter = properties.length > 1 ? selectedPropertyId : undefined;
  const { beds } = useBeds(ownerId, propertyFilter);
  const rooms = useMemo(
    () =>
      Array.from(new Set(beds.filter((b) => !b.deletedAt && b.roomNumber).map((b) => b.roomNumber))).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      ),
    [beds]
  );

  const [period, setPeriod] = useState(() => istTodayIso(Date.now()).slice(0, 7));
  const [bills, setBills] = useState<UtilityBill[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | UtilityBillStatus>('all');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period });
      if (propertyFilter) qs.set('propertyId', propertyFilter);
      const data = await apiGet<{ bills?: UtilityBill[] }>(`/api/utilities?${qs.toString()}`);
      setBills(data.bills || []);
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(errorMessage(e, 'Could not load utility bills'));
    } finally {
      setLoading(false);
    }
  }, [period, propertyFilter]);

  useEffect(() => {
    if (!ownerId) return;
    // Defer so setState runs after commit, not in the effect body (cascading-render lint rule).
    let active = true;
    queueMicrotask(() => {
      if (active) load();
    });
    return () => {
      active = false;
    };
  }, [ownerId, load]);

  const live = bills.filter((b) => b.status !== 'void');
  const billedPaise = live.reduce((s, b) => s + b.totalPaise, 0);
  const chargedPaise = live.reduce(
    (s, b) => s + b.allocations.filter((a) => a.status === 'applied').reduce((x, a) => x + a.sharePaise, 0),
    0
  );
  const actionCount = live.filter((b) => b.status === 'draft' || b.status === 'partial').length;
  const visible = filter === 'all' ? bills : bills.filter((b) => b.status === filter);
  const openBill = openId ? bills.find((b) => b.id === openId) || null : null;

  const replaceBill = (bill: UtilityBill) =>
    setBills((list) => (list.some((b) => b.id === bill.id) ? list.map((b) => (b.id === bill.id ? bill : b)) : [bill, ...list]));

  return (
    <div className="space-y-5">
      <PageHeader
        icon="bolt"
        tint="amber"
        title="Utilities"
        highlight="& Split"
        subtitle="Record power, water and internet bills and split them fairly into rent."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> New bill
          </Button>
        }
      />

      <div className="flex items-center gap-2">
        <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => setPeriod((p) => shiftPeriod(p, -1))}>
          <ChevronLeft />
        </Button>
        <label className="sr-only" htmlFor="util-month">
          Billing month
        </label>
        <input
          id="util-month"
          type="month"
          className="field h-11 min-w-0 flex-1 rounded-full px-4 text-center font-bold sm:max-w-[220px] sm:flex-none"
          value={period}
          onChange={(e) => e.target.value && setPeriod(e.target.value)}
        />
        <Button variant="outline" size="icon" aria-label="Next month" onClick={() => setPeriod((p) => shiftPeriod(p, 1))}>
          <ChevronRight />
        </Button>
      </div>

      {loading ? (
        <StatGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 stagger">
          <StatTile icon="bolt" tint="amber" label="Bills" value={live.length} caption={formatPeriodLabel(period)} />
          <StatTile icon="wallet-orange" tint="peach" label="Total Billed" value={rupeeText(billedPaise)} />
          <StatTile icon="rupee" tint="mint" label="Added to Rent" value={rupeeText(chargedPaise)} />
          <StatTile icon="alert" tint="rose" label="Needs Action" value={actionCount} />
        </div>
      )}

      {loadError && !loading && (
        <InfoBanner
          tone="danger"
          title="Couldn't load bills"
          description={loadError}
          action={
            <Button variant="outline" size="sm" onClick={load}>
              Try again
            </Button>
          }
        />
      )}

      {!loading && actionCount > 0 && (
        <InfoBanner
          tone="warning"
          title={`${actionCount} bill${actionCount === 1 ? '' : 's'} not fully applied`}
          description="Open a bill to review the split and add it to residents' rent."
        />
      )}

      <FilterChips<'all' | UtilityBillStatus>
        options={[
          { value: 'all', label: 'All', count: bills.length },
          { value: 'draft', label: 'Not applied', count: bills.filter((b) => b.status === 'draft').length },
          { value: 'partial', label: 'Partly applied', count: bills.filter((b) => b.status === 'partial').length },
          { value: 'applied', label: 'Applied', count: bills.filter((b) => b.status === 'applied').length },
          { value: 'void', label: 'Voided', count: bills.filter((b) => b.status === 'void').length },
        ]}
        value={filter}
        onChange={setFilter}
      />

      {loading ? (
        <ListSkeleton rows={4} />
      ) : visible.length === 0 ? (
        <div className="app-card">
          <EmptyState
            icon3d="bolt"
            tint="amber"
            title={filter === 'all' ? `No bills for ${formatPeriodLabel(period)}` : 'No bills in this filter'}
            description="Record an electricity, water or internet bill and PGPass shows exactly how it's split before anything is charged."
            action={
              filter === 'all' ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" /> New bill
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <SectionCard title={`${formatPeriodLabel(period)} bills`} icon="report" action={<span className="chip font-mono-numbers">{visible.length}</span>}>
          <ul className="divide-y divide-line stagger">
            {visible.map((b) => {
              const tv = TYPE_VISUAL[b.type] || TYPE_VISUAL.other;
              const m = STATUS_META[b.status];
              return (
                <li key={b.id}>
                  <ActivityRow
                    icon={tv.icon}
                    tint={tv.tint}
                    title={b.scope === 'room' ? `Room ${b.roomNumber}` : 'Whole PG'}
                    subtitle={
                      <span className="flex min-w-0 items-center gap-1.5 pt-0.5">
                        <Badge variant={m.badge} dot className="shrink-0">
                          {m.label}
                        </Badge>
                        <span className="truncate">
                          {UTILITY_TYPE_LABELS[b.type]} · {UTILITY_RULE_LABELS[b.rule]} · {b.allocations.length} resident
                          {b.allocations.length === 1 ? '' : 's'}
                          {b.provider ? ` · ${b.provider}` : ''}
                        </span>
                      </span>
                    }
                    trailing={
                      <span className={`font-mono-numbers text-[14.5px] font-extrabold ${b.status === 'void' ? 'text-faint line-through' : 'text-ink'}`}>
                        {rupeeText(b.totalPaise)}
                      </span>
                    }
                    onClick={() => setOpenId(b.id)}
                  />
                </li>
              );
            })}
          </ul>
        </SectionCard>
      )}

      {creating && (
        <NewBillDrawer
          period={period}
          rooms={rooms}
          propertyId={selectedPropertyId || undefined}
          onClose={() => setCreating(false)}
          onSaved={(bill) => {
            setCreating(false);
            if (bill.period === period) replaceBill(bill);
            else setPeriod(bill.period);
            setOpenId(bill.id);
          }}
        />
      )}
      {openBill && <BillDetailDrawer bill={openBill} onClose={() => setOpenId(null)} onChanged={replaceBill} />}
    </div>
  );
}

export default function UtilitiesPage() {
  return (
    <OwnerOnlyGuard>
      <UtilitiesView />
    </OwnerOnlyGuard>
  );
}
