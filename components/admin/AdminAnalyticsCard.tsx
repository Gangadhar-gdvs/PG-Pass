'use client';

import React, { useId } from 'react';
import { DonutChart, SectionCard } from '@/components/ui/dashboard-kit';
import { LegendRow } from '@/components/admin/AdminMisc';
import { fmtCount } from '@/components/admin/adminTypes';
import { formatCurrency } from '@/lib/utils';
import type { SuperAdminPgOverview } from '@/lib/server/services/adminOverview.service';

/**
 * Platform Analytics card matching the two-zone reference layout:
 *  - Left: Occupancy DonutChart + occupied/vacant legend
 *  - Right: Real per-PG occupancy curve + this month's paid/pending bill counts
 * All figures come from per-PG COUNT/SUM aggregations (no list reads).
 */
export function AdminAnalyticsCard({
  occupancyPct,
  occupiedBeds,
  totalBeds,
  paidBills,
  pendingBills,
  occupiedRent,
  allPgs,
}: {
  occupancyPct: number;
  occupiedBeds: number;
  totalBeds: number;
  /** This month's paid / pending rent bills across the loaded PGs. */
  paidBills: number;
  pendingBills: number;
  /** Monthly rent of occupied beds across the loaded PGs (₹). */
  occupiedRent: number;
  allPgs: SuperAdminPgOverview[];
}) {
  const gradId = useId().replace(/:/g, '');
  const vacantBeds = Math.max(0, totalBeds - occupiedBeds);

  // Build real points from loaded PGs (up to 6 PGs) — zero fabricated values.
  const samplePgs = allPgs.slice(0, 6);
  const points = samplePgs.map((pg, idx) => {
    const pct = pg.totalBeds > 0 ? Math.round((pg.occupiedBeds / pg.totalBeds) * 100) : 0;
    const shortName = pg.owner.pgName?.trim()
      ? pg.owner.pgName.trim().slice(0, 7)
      : `PG ${idx + 1}`;
    return { pct, label: shortName };
  });

  // Pad to at least 2 points for a valid SVG path when 0 or 1 PG is loaded.
  const chartPoints =
    points.length >= 2
      ? points
      : points.length === 1
        ? [{ pct: points[0].pct, label: points[0].label }, { pct: points[0].pct, label: 'Now' }]
        : [
            { pct: 0, label: 'PG 1' },
            { pct: 0, label: 'PG 2' },
            { pct: 0, label: 'PG 3' },
            { pct: 0, label: 'PG 4' },
          ];

  const W = 280;
  const H = 112;
  const padX = 14;
  const padTop = 18;
  const padBottom = 10;
  const usableW = W - padX * 2;
  const usableH = H - padTop - padBottom;

  const coords = chartPoints.map((pt, i) => {
    const x = padX + (usableW * i) / Math.max(1, chartPoints.length - 1);
    const y = padTop + usableH - (Math.max(0, Math.min(100, pt.pct)) / 100) * usableH;
    return { x, y, ...pt };
  });

  // Smooth cubic bezier path through points
  const linePath = coords.reduce((acc, pt, i, arr) => {
    if (i === 0) return `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    const prev = arr[i - 1];
    const cx = ((prev.x + pt.x) / 2).toFixed(1);
    return `${acc} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${pt.y.toFixed(1)}, ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }, '');

  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${H} L ${first.x.toFixed(1)} ${H} Z`;

  return (
    <SectionCard
      title="Platform Analytics"
      icon="chart"
      className="h-full flex flex-col justify-between"
      action={<span className="chip shrink-0">This month</span>}
    >
      <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-[auto_minmax(0,1fr)] xl:grid-cols-[1.05fr_1fr]">
        {/* Left zone: Donut + occupied/vacant breakdown */}
        <div className="flex flex-col items-center gap-4 sm:flex-row">
          <div className="shrink-0">
            <DonutChart
              percent={occupancyPct}
              label={totalBeds > 0 ? undefined : '—'}
              sublabel="Occupancy"
              size={136}
              stroke={16}
            />
          </div>
          <div className="w-full min-w-0 flex-1">
            <div className="divide-y divide-line">
              <LegendRow dot="bg-brand" label="Occupied" value={fmtCount(occupiedBeds)} />
              <LegendRow dot="bg-brand-200" label="Vacant" value={fmtCount(vacantBeds)} />
              <LegendRow dot="bg-info" label="Total beds" value={fmtCount(totalBeds)} />
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-bold">
              <span className="text-success-ink font-mono-numbers">
                Paid bills: {fmtCount(paidBills)}
              </span>
              <span className="text-warning-ink font-mono-numbers">
                Pending bills: {fmtCount(pendingBills)}
              </span>
            </div>
          </div>
        </div>

        {/* Right zone: Per-PG occupancy curve + real collected pill */}
        <div className="well relative flex flex-col justify-between px-3.5 pt-3 pb-2.5">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-bold text-ink-2">
              {allPgs.length > 0 ? `PG Occupancy (${samplePgs.length} shown)` : 'PG Occupancy'}
            </span>
            <span
              title="Monthly rent from occupied beds"
              className="inline-flex items-center rounded-full bg-[image:var(--grad-brand)] px-2.5 py-0.5 text-[11px] font-bold text-white shadow-[0_6px_14px_-6px_rgba(106,43,234,0.65)] font-mono-numbers"
            >
              {formatCurrency(occupiedRent)}
              <span className="sr-only"> monthly rent from occupied beds</span>
            </span>
          </div>

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[104px] w-full overflow-visible"
            role="img"
            aria-label="Loaded PGs occupancy overview"
          >
            <defs>
              <linearGradient id={`${gradId}-fill`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0.02" />
              </linearGradient>
              <linearGradient id={`${gradId}-stroke`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#A066FF" />
                <stop offset="100%" stopColor="#6123E6" />
              </linearGradient>
            </defs>

            {/* Subtle horizontal guide lines */}
            {[25, 65].map((yLine) => (
              <line
                key={yLine}
                x1={padX}
                x2={W - padX}
                y1={yLine}
                y2={yLine}
                stroke="#E4DBFB"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
            ))}

            <path d={areaPath} fill={`url(#${gradId}-fill)`} />
            <path
              d={linePath}
              fill="none"
              stroke={`url(#${gradId}-stroke)`}
              strokeWidth="2.8"
              strokeLinecap="round"
            />

            {coords.map((pt, i) => (
              <circle
                key={`${pt.label}-${i}`}
                cx={pt.x}
                cy={pt.y}
                r={i === coords.length - 1 ? 4.5 : 3.2}
                fill="#FFFFFF"
                stroke="#7B3FF2"
                strokeWidth={i === coords.length - 1 ? 2.5 : 2}
              />
            ))}
          </svg>

          <div className="mt-1 flex items-center justify-between gap-1 px-1">
            {chartPoints.map((pt, i) => (
              <span key={`${pt.label}-lbl-${i}`} className="truncate text-[10.5px] font-semibold text-muted">
                {pt.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </SectionCard>
  );
}
