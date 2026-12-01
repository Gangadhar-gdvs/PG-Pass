import type { Bed, RentRecord } from '@/types';
import { isOwed } from '@/lib/client/rentStatus';

/**
 * Pure bed / billing-period helpers shared by the Rooms & Beds page, its cards
 * and the Home occupancy summary. No React, no clock reads — unit-tested in
 * tests/unit/ui-bedStatus.test.ts.
 */

/** What a bed shows for the selected billing month. */
export type BedPeriodStatus = 'vacant' | 'maintenance' | 'guest' | 'paid' | 'verify' | 'due' | 'noBill';

/**
 * Payment state comes ONLY from the selected month's rent record (records link
 * to the resident, resolved via `bed.tenantId`), never from the bed's
 * month-agnostic status. No record, or a `cancelled` one (voided after a
 * move-out), means there is no bill that month — never "due".
 */
export function bedPeriodStatus(
  bed: Pick<Bed, 'status'>,
  record?: Pick<RentRecord, 'status'> | null
): BedPeriodStatus {
  if (bed.status === 'vacant') return 'vacant';
  if (bed.status === 'maintenance') return 'maintenance';
  if (bed.status === 'guest') return 'guest';
  if (!record || !isOwed(record)) return record?.status === 'paid' ? 'paid' : 'noBill';
  return record.status === 'verify' ? 'verify' : 'due';
}

/**
 * A resident or guest is in the bed. Such a bed changes status only through
 * move-out / guest checkout (the API refuses otherwise), and can't be removed.
 */
export function bedHasOccupant(bed: Pick<Bed, 'status' | 'tenantId'>): boolean {
  return !!bed.tenantId || (bed.status !== 'vacant' && bed.status !== 'maintenance');
}

/** Occupancy bucket used by the room/floor counts and the Home summary. */
export type OccupancyKind = 'occupied' | 'vacant' | 'maintenance' | 'guest';

export function occupancyKind(bed: Pick<Bed, 'status'>): OccupancyKind {
  if (bed.status === 'vacant') return 'vacant';
  if (bed.status === 'maintenance') return 'maintenance';
  if (bed.status === 'guest') return 'guest';
  return 'occupied';
}

export interface FloorOccupancy {
  floor: number;
  /** Beds on this floor, ordered by room (numeric) then bed label. */
  beds: Bed[];
  rooms: number;
  occupied: number;
  guest: number;
  vacant: number;
  maintenance: number;
}

const byRoomThenLabel = (a: Bed, b: Bed) =>
  a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }) ||
  a.bedLabel.localeCompare(b.bedLabel, undefined, { numeric: true });

/** Per-floor occupancy counts (floors ascending) for the compact Home summary. */
export function floorOccupancy(beds: Bed[]): FloorOccupancy[] {
  const floors = new Map<number, Bed[]>();
  for (const b of beds) {
    const list = floors.get(b.floor) ?? [];
    list.push(b);
    floors.set(b.floor, list);
  }
  return Array.from(floors.entries())
    .sort(([a], [b]) => a - b)
    .map(([floor, list]) => {
      const sorted = [...list].sort(byRoomThenLabel);
      const count = (k: OccupancyKind) => sorted.filter((b) => occupancyKind(b) === k).length;
      return {
        floor,
        beds: sorted,
        rooms: new Set(sorted.map((b) => b.roomNumber)).size,
        occupied: count('occupied'),
        guest: count('guest'),
        vacant: count('vacant'),
        maintenance: count('maintenance'),
      };
    });
}

/* ---------------- Billing period (YYYY-MM) ---------------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Move a `YYYY-MM` period by `delta` months (pure arithmetic, crosses years). */
export function shiftPeriod(period: string, delta: number): string {
  const [y, m] = period.split('-').map(Number);
  const index = y * 12 + (m - 1) + delta;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** `2026-11` → `Nov 2026`. */
export function labelPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${MONTHS[m - 1] ?? ''} ${y}`.trim();
}

/* ---------------- Adding rooms ---------------- */

/**
 * Next free room number on a floor — `${floor}01`, `${floor}02`, … — skipping
 * numbers already in `taken` (existing rooms and ones allocated earlier in the
 * same run), then reserving it. Keeps "Add room / beds" from colliding with
 * rooms that already exist (the server would keep those untouched and add
 * nothing).
 */
export function nextFreeRoomNumber(floor: number, taken: Set<string>): string {
  for (let i = 1; ; i++) {
    const candidate = `${floor}${String(i).padStart(2, '0')}`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
}

/* ---------------- Inventory edit validation ---------------- */

/** Highest monthly bed rent accepted in the edit form (₹10 lakh). */
export const MAX_BED_RENT_RUPEES = 10_00_000;

/**
 * Parse a rent typed in rupees into integer paise. Returns null for blank,
 * non-numeric, zero/negative or absurd values.
 */
export function rentInputToPaise(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const rupees = Number(trimmed);
  if (!Number.isFinite(rupees) || rupees <= 0 || rupees > MAX_BED_RENT_RUPEES) return null;
  const paise = Math.round(rupees * 100);
  return paise > 0 ? paise : null;
}

export const MAX_BED_LABEL_LENGTH = 20;

/** Trim + collapse inner whitespace; null when empty or too long. */
export function normalizeBedLabel(input: string): string | null {
  const label = input.trim().replace(/\s+/g, ' ');
  if (!label || label.length > MAX_BED_LABEL_LENGTH) return null;
  return label;
}

/** Another live bed in the same room (and property) already uses this label. */
export function bedLabelTaken(beds: Bed[], bed: Bed, label: string): boolean {
  const wanted = label.toLowerCase();
  return beds.some(
    (b) =>
      b.id !== bed.id &&
      !b.deletedAt &&
      (b.propertyId ?? '') === (bed.propertyId ?? '') &&
      b.roomNumber === bed.roomNumber &&
      b.bedLabel.toLowerCase() === wanted
  );
}
