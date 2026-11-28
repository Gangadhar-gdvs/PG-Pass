'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOwnerSession } from '@/hooks/useOwner';
import { useBeds } from '@/hooks/useBeds';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/input';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { CardListSkeleton, StatGridSkeleton } from '@/components/ui/skeletons';
import { ActivityRow, FilterChips, InfoBanner, PageHeader, SectionCard, StatTile } from '@/components/ui/dashboard-kit';
import { type Icon3DName, type Tint } from '@/components/brand/Icon3D';
import { errorMessage, formatDateIN } from '@/lib/utils';
import { apiGet } from '@/lib/client/api';
import {
  ASSET_CATEGORY_LABELS,
  ASSET_CONDITION_LABELS,
  istTodayIso,
  warrantyStatus,
  type AssetSummary,
} from '@/lib/assets';
import { CalendarDays, Plus, ShieldCheck } from 'lucide-react';
import type { Asset, AssetCategory, AssetCondition } from '@/types';
import { AssetDrawer } from '@/components/owner/AssetDrawer';

/* ---------------- presentation maps ---------------- */

const CATEGORY_VISUAL: Record<AssetCategory, { icon: Icon3DName; tint: Tint }> = {
  furniture: { icon: 'bed', tint: 'violet' },
  appliance: { icon: 'tools-purple', tint: 'rose' },
  electrical: { icon: 'bolt', tint: 'amber' },
  bedding: { icon: 'bed-teal', tint: 'mint' },
  other: { icon: 'grid', tint: 'slate' },
};

const CONDITION_BADGE: Record<AssetCondition, NonNullable<BadgeProps['variant']>> = {
  good: 'paid',
  fair: 'cyan',
  damaged: 'pending',
  missing: 'danger',
};

const CONDITIONS = Object.keys(ASSET_CONDITION_LABELS) as AssetCondition[];

const EMPTY_SUMMARY: AssetSummary = {
  entries: 0,
  totalQuantity: 0,
  byCondition: { good: 0, fair: 0, damaged: 0, missing: 0 },
  needsAttention: 0,
  warrantyExpiringSoon: 0,
};

// Server errors are `{ error, code, requestId }` — shared extractor (R-A3).
/* ---------------- Page ---------------- */

export default function InventoryPage() {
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
  const [todayIso] = useState(() => istTodayIso(Date.now()));

  const [assets, setAssets] = useState<Asset[]>([]);
  const [summary, setSummary] = useState<AssetSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | AssetCondition>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Asset | null>(null);
  const [creating, setCreating] = useState<{ room?: string } | null>(null);

  // `silent` refreshes in place (after a save) without flashing the skeletons.
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = propertyFilter ? `?propertyId=${encodeURIComponent(propertyFilter)}` : '';
      const data = await apiGet<{ assets?: Asset[]; summary?: typeof EMPTY_SUMMARY }>(`/api/assets${qs}`);
      setAssets(data.assets || []);
      setSummary(data.summary || EMPTY_SUMMARY);
      setLoadError(null);
    } catch (e: unknown) {
      setLoadError(errorMessage(e, 'Could not load the inventory'));
    } finally {
      setLoading(false);
    }
  }, [propertyFilter]);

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

  const q = query.trim().toLowerCase();
  const visible = assets.filter(
    (a) =>
      (filter === 'all' || a.condition === filter) &&
      (!q ||
        a.name.toLowerCase().includes(q) ||
        (a.roomNumber || '').toLowerCase().includes(q) ||
        ASSET_CATEGORY_LABELS[a.category].toLowerCase().includes(q) ||
        (a.notes || '').toLowerCase().includes(q))
  );

  // Group by room (numeric order), common areas last. Server already sorts.
  const groups: Array<{ key: string; title: string; room?: string; items: Asset[] }> = [];
  for (const a of visible) {
    const key = a.location === 'common' ? '__common' : `room:${a.roomNumber}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, title: a.location === 'common' ? 'Common areas' : `Room ${a.roomNumber}`, room: a.roomNumber || undefined, items: [] };
      groups.push(g);
    }
    g.items.push(a);
  }

  const replaceAsset = (asset: Asset) => {
    setAssets((list) => (list.some((a) => a.id === asset.id) ? list.map((a) => (a.id === asset.id ? asset : a)) : [asset, ...list]));
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon="tools"
        tint="indigo"
        title="Room"
        highlight="Inventory"
        subtitle="What's in each room, its condition, and anything that needs fixing."
        actions={
          <Button onClick={() => setCreating({})}>
            <Plus className="h-4 w-4" /> Add item
          </Button>
        }
      />

      {loading ? (
        <StatGridSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 stagger">
          <StatTile icon="grid" tint="indigo" label="Items" value={summary.entries} caption={`${summary.totalQuantity} units`} />
          <StatTile icon="check" tint="mint" label="Good" value={summary.byCondition.good} />
          <StatTile icon="alert" tint="peach" label="Needs Attention" value={summary.needsAttention} />
          <StatTile icon="calendar-clock" tint="violet" label="Warranty ≤ 30 days" value={summary.warrantyExpiringSoon} />
        </div>
      )}

      {loadError && !loading && (
        <InfoBanner
          tone="danger"
          title="Couldn't load the inventory"
          description={loadError}
          action={
            <Button variant="outline" size="sm" onClick={() => load()}>
              Try again
            </Button>
          }
        />
      )}

      {!loading && summary.needsAttention > 0 && (
        <InfoBanner
          tone="warning"
          title={`${summary.needsAttention} item${summary.needsAttention === 1 ? '' : 's'} damaged or missing`}
          description="Repair, replace or recover them — every condition change is kept in the item's history."
        />
      )}

      <div className="space-y-3">
        <SearchInput
          placeholder="Search items, rooms or notes"
          aria-label="Search inventory"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <FilterChips<'all' | AssetCondition>
          options={[
            { value: 'all', label: 'All', count: summary.entries },
            ...CONDITIONS.map((c) => ({ value: c, label: ASSET_CONDITION_LABELS[c], count: summary.byCondition[c] })),
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>

      {loading ? (
        <CardListSkeleton rows={3} height="h-40" cols={2} />
      ) : groups.length === 0 ? (
        <div className="app-card">
          <EmptyState
            icon3d="tools"
            tint="indigo"
            title={assets.length === 0 ? 'No items recorded yet' : 'Nothing matches'}
            description={
              assets.length === 0
                ? 'Start a checklist for each room — beds, mattresses, fans, tables — so move-in and move-out inspections are quick.'
                : 'Try a different search or condition filter.'
            }
            action={
              assets.length === 0 ? (
                <Button onClick={() => setCreating({})}>
                  <Plus className="h-4 w-4" /> Add item
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 stagger">
          {groups.map((g) => {
            const attention = g.items.filter((a) => a.condition === 'damaged' || a.condition === 'missing').length;
            return (
              <SectionCard
                key={g.key}
                title={g.title}
                icon={g.key === '__common' ? 'building' : 'bed'}
                action={
                  <span className="flex items-center gap-1.5">
                    {attention > 0 && (
                      <Badge variant="danger" dot>
                        {attention} to fix
                      </Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Add item to ${g.title}`}
                      onClick={() => setCreating({ room: g.room })}
                    >
                      <Plus />
                    </Button>
                  </span>
                }
              >
                <ul className="divide-y divide-line">
                  {g.items.map((a) => {
                    const v = CATEGORY_VISUAL[a.category] || CATEGORY_VISUAL.other;
                    const ws = warrantyStatus(a.warrantyUntil, todayIso);
                    return (
                      <li key={a.id}>
                        <ActivityRow
                          icon={v.icon}
                          tint={v.tint}
                          title={
                            <>
                              {a.name}
                              {a.quantity !== 1 && <span className="font-mono-numbers font-semibold text-muted"> ×{a.quantity}</span>}
                            </>
                          }
                          subtitle={
                            <span className="inline-flex items-center gap-1.5">
                              {ASSET_CATEGORY_LABELS[a.category]}
                              {ws === 'expiring' && (
                                <span className="inline-flex items-center gap-1 text-warning-ink">
                                  <ShieldCheck className="h-3.5 w-3.5" /> Warranty ends {formatDateIN(a.warrantyUntil)}
                                </span>
                              )}
                              {ws !== 'expiring' && a.purchaseDate && (
                                <span className="inline-flex items-center gap-1">
                                  <CalendarDays className="h-3.5 w-3.5" /> {formatDateIN(a.purchaseDate)}
                                </span>
                              )}
                            </span>
                          }
                          trailing={
                            <Badge variant={CONDITION_BADGE[a.condition]} dot>
                              {ASSET_CONDITION_LABELS[a.condition]}
                            </Badge>
                          }
                          onClick={() => setEditing(a)}
                        />
                      </li>
                    );
                  })}
                </ul>
              </SectionCard>
            );
          })}
        </div>
      )}

      {(creating || editing) && (
        <AssetDrawer
          asset={editing}
          rooms={rooms}
          propertyId={selectedPropertyId || undefined}
          defaultRoom={creating?.room}
          todayIso={todayIso}
          onClose={() => {
            setCreating(null);
            setEditing(null);
          }}
          onSaved={(asset) => {
            replaceAsset(asset);
            setCreating(null);
            setEditing(null);
            load(true); // refresh server-computed summary
          }}
          onDeleted={(id) => {
            setAssets((list) => list.filter((a) => a.id !== id));
            setEditing(null);
            load(true);
          }}
        />
      )}
    </div>
  );
}
