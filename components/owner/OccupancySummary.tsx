'use client';

import React, { useId, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Luggage, Wrench, X } from 'lucide-react';
import type { Bed } from '@/types';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Icon3D, IconBubble } from '@/components/brand/Icon3D';
import { floorOccupancy, occupancyKind, type OccupancyKind } from './beds/bedStatus';

/** Above this many beds the per-bed mini grid is replaced by per-floor bars. */
const MINI_GRID_MAX_BEDS = 60;
/** Floors listed before "+N more floors". */
const MAX_FLOORS = 6;

const KIND_LABEL: Record<OccupancyKind, string> = {
  occupied: 'Occupied',
  guest: 'Guest',
  vacant: 'Vacant',
  maintenance: 'Under maintenance',
};

const CHIP_CLASS: Record<OccupancyKind, string> = {
  occupied:
    'bg-[image:var(--grad-brand)] text-white shadow-[0_6px_14px_-8px_rgba(106,43,234,0.6)]',
  guest: 'bg-info-bg text-info-ink ring-1 ring-inset ring-info-line',
  vacant: 'border border-dashed border-line-strong bg-white/80 text-muted',
  maintenance: 'bg-warning-bg text-warning-ink ring-1 ring-inset ring-warning-line',
};

/** Accessible name matching the Rooms & Beds tiles ("Bed 101-A, Kiran Rao"). */
function chipLabel(bed: Bed, kind: OccupancyKind): string {
  if (kind === 'vacant') return `Bed ${bed.bedLabel}, vacant`;
  if (kind === 'maintenance') return `Bed ${bed.bedLabel}, under maintenance`;
  return `Bed ${bed.bedLabel}, ${bed.tenantName || KIND_LABEL[kind].toLowerCase()}`;
}

/**
 * Read-only occupancy snapshot for Home: per-floor occupied / vacant counts and
 * a mini bed grid. Tapping a bed peeks at it; everything that changes a bed
 * lives on Rooms & Beds (`/beds`).
 */
export function OccupancySummary({
  beds,
  canOpen,
  totalBeds,
}: {
  beds: Bed[];
  /** The viewer may open /beds (owner, or staff with beds / residents / rent). */
  canOpen: boolean;
  /** Whole-PG bed count from the server summary (the live window may hold fewer). */
  totalBeds?: number;
}) {
  const uid = useId();
  const [peekId, setPeekId] = useState<string | null>(null);
  const floors = floorOccupancy(beds);
  const totals = floors.reduce(
    (t, f) => ({
      occupied: t.occupied + f.occupied + f.guest,
      vacant: t.vacant + f.vacant,
      maintenance: t.maintenance + f.maintenance,
    }),
    { occupied: 0, vacant: 0, maintenance: 0 }
  );
  const showChips = beds.length <= MINI_GRID_MAX_BEDS;
  const shownFloors = floors.slice(0, MAX_FLOORS);
  const hiddenFloors = floors.length - shownFloors.length;
  const windowed = (totalBeds ?? 0) > beds.length;
  const peekBed = peekId ? beds.find((b) => b.id === peekId) ?? null : null;
  const usedKinds = new Set(beds.map((b) => occupancyKind(b)));

  return (
    <section aria-labelledby={`${uid}-title`} className="app-card p-3.5 sm:p-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 id={`${uid}-title`} className="flex min-w-0 items-center gap-2 text-[15.5px] font-bold tracking-[-0.015em] text-ink">
          <Icon3D name="bed" size={24} />
          <span className="truncate">Bed inventory</span>
        </h2>
        {canOpen && (
          <Link
            href="/beds"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 text-[13px] font-bold text-brand-700 transition-all hover:gap-1.5"
          >
            Rooms &amp; Beds <ArrowRight className="h-4 w-4" strokeWidth={2.4} />
          </Link>
        )}
      </div>

      <p className="mb-3 text-[12.5px] font-medium text-muted">
        <span className="font-mono-numbers font-bold text-ink-2">{totals.occupied}</span> occupied ·{' '}
        <span className="font-mono-numbers font-bold text-ink-2">{totals.vacant}</span> vacant
        {totals.maintenance > 0 && (
          <>
            {' '}· <span className="font-mono-numbers font-bold text-ink-2">{totals.maintenance}</span> under maintenance
          </>
        )}
        {windowed && ` · latest ${beds.length} of ${totalBeds} beds`}
      </p>

      <ul className="space-y-2.5">
        {shownFloors.map((f) => {
          const occupied = f.occupied + f.guest;
          const pct = f.beds.length ? Math.round((occupied / f.beds.length) * 100) : 0;
          return (
            <li key={f.floor} className="well p-3">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                <span className="text-[13.5px] font-extrabold tracking-[-0.01em] text-ink">
                  Floor {f.floor}
                  <span className="ml-1.5 text-xs font-medium text-muted">
                    {f.rooms} {f.rooms === 1 ? 'room' : 'rooms'} · {f.beds.length} beds
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="brand" dot>
                    {occupied} occupied
                  </Badge>
                  <Badge variant="vacant" dot>
                    {f.vacant} vacant
                  </Badge>
                  {f.maintenance > 0 && (
                    <Badge variant="pending" dot>
                      {f.maintenance} maintenance
                    </Badge>
                  )}
                </span>
              </div>

              {showChips ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {f.beds.map((bed) => {
                    const kind = occupancyKind(bed);
                    const active = peekId === bed.id;
                    return (
                      <button
                        key={bed.id}
                        type="button"
                        aria-label={chipLabel(bed, kind)}
                        aria-pressed={active}
                        aria-controls={`${uid}-peek`}
                        title={chipLabel(bed, kind)}
                        onClick={() => {
                          setPeekId(active ? null : bed.id);
                          // The preview renders below every floor — bring it into
                          // view, or on a multi-floor PG the tap looked dead.
                          if (!active) {
                            requestAnimationFrame(() =>
                              document
                                .getElementById(`${uid}-peek`)
                                ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
                            );
                          }
                        }}
                        className={`relative grid h-11 min-w-11 place-items-center rounded-xl px-1.5 font-mono-numbers text-[10.5px] font-extrabold leading-none press ${CHIP_CLASS[kind]} ${
                          active ? 'outline-2 outline-offset-2 outline-brand' : ''
                        }`}
                      >
                        <span className="max-w-[4.5rem] truncate">{bed.bedLabel}</span>
                        {kind === 'maintenance' && (
                          <Wrench aria-hidden className="absolute right-0.5 top-0.5 h-2.5 w-2.5" />
                        )}
                        {kind === 'guest' && <Luggage aria-hidden className="absolute right-0.5 top-0.5 h-2.5 w-2.5" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className="mt-2.5 h-2 overflow-hidden rounded-full bg-lilac-2"
                  role="img"
                  aria-label={`Floor ${f.floor}: ${pct}% occupied`}
                >
                  <div className="h-full rounded-full bg-[image:var(--grad-brand)]" style={{ width: `${pct}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {hiddenFloors > 0 && (
        <p className="mt-2.5 px-1 text-xs font-semibold text-muted">
          +{hiddenFloors} more {hiddenFloors === 1 ? 'floor' : 'floors'}
          {canOpen ? (
            <>
              {' — '}
              <Link href="/beds" className="font-bold text-brand-700 underline-offset-2 hover:underline">
                see them all on Rooms &amp; Beds
              </Link>
            </>
          ) : (
            '.'
          )}
        </p>
      )}

      {/* Peek at one bed (read-only). */}
      <div id={`${uid}-peek`} aria-live="polite">
        {peekBed && (
          <div className="well mt-3 flex flex-wrap items-center gap-3 p-3 animate-pop">
            <IconBubble
              icon={occupancyKind(peekBed) === 'maintenance' ? 'wrench-orange' : occupancyKind(peekBed) === 'vacant' ? 'bed' : 'users'}
              tint={occupancyKind(peekBed) === 'maintenance' ? 'peach' : 'sky'}
              size={40}
            />
            <div className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-bold text-ink">
                Bed {peekBed.bedLabel}
                <span className="font-medium text-muted"> · Room {peekBed.roomNumber}</span>
              </span>
              <span className="block truncate text-xs font-medium text-muted">
                {occupancyKind(peekBed) === 'occupied' || occupancyKind(peekBed) === 'guest'
                  ? `${peekBed.tenantName || KIND_LABEL[occupancyKind(peekBed)]} · ${KIND_LABEL[occupancyKind(peekBed)]}`
                  : KIND_LABEL[occupancyKind(peekBed)]}{' '}
                · <span className="font-mono-numbers">{formatCurrency(peekBed.monthlyRent)}</span>/month
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canOpen && (
                <Link href={`/beds?bed=${encodeURIComponent(peekBed.id)}`} className="btn-soft h-11 px-4 text-sm">
                  Open
                </Link>
              )}
              <button
                type="button"
                onClick={() => setPeekId(null)}
                aria-label="Close bed preview"
                className="grid h-11 w-11 place-items-center rounded-full border border-white bg-white text-ink-2 shadow-[0_6px_14px_-8px_rgba(70,40,160,0.4)] hover:text-brand-700 press"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {showChips && beds.length > 0 && (
        <ul className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[11.5px] font-semibold text-muted" aria-label="Legend">
          {(['occupied', 'guest', 'vacant', 'maintenance'] as OccupancyKind[])
            .filter((k) => k === 'occupied' || k === 'vacant' || usedKinds.has(k))
            .map((k) => (
              <li key={k} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={`inline-block h-3 w-3 rounded ${CHIP_CLASS[k]}`} />
                {KIND_LABEL[k]}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
