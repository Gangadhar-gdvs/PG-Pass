/**
 * Rent over time — pure helpers shared by the services, the nightly bill job and
 * the owner UI (roadmap, 8 Dec 2026).
 *
 * A stay carries:
 *   - `rentAmountPaise`: the rent in force now;
 *   - `scheduledRent`: at most ONE pending change `{ effectivePeriod, amountPaise }`
 *     (a rent revision that starts in a future month);
 *   - `rentHistory`: append-only log of every change (revision, bed move, bed price edit).
 * The rent for a billing month is the scheduled amount from its effective month
 * on, otherwise the current rent.
 */

export interface ScheduledRent {
  effectivePeriod: string; // YYYY-MM
  amountPaise: number;
}

export interface RentChange {
  kind: 'revision' | 'transfer' | 'bed_price';
  fromPaise: number | null;
  toPaise: number;
  effectivePeriod: string;
  reason?: string | null;
  by: string;
  /** ISO timestamp. */
  at: string;
}

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The rent to bill for `period` (YYYY-MM), or undefined if none is stored. */
export function rentForPeriod(
  t: { rentAmountPaise?: number | null; scheduledRent?: ScheduledRent | null },
  period: string
): number | undefined {
  const s = t.scheduledRent;
  if (s && s.amountPaise > 0 && period >= s.effectivePeriod) return s.amountPaise;
  return typeof t.rentAmountPaise === 'number' && t.rentAmountPaise > 0 ? t.rentAmountPaise : undefined;
}

/**
 * A bill with its base-rent line set to `rentPaise`; every other line (utility
 * shares, adjustments) is kept and the total recomputed. The base-rent line is
 * the one labelled "…rent…", else the first; one is added if the bill has none.
 */
export function withBaseRent<T extends { lineItems?: Array<{ label: string; amountPaise: number }>; amountDuePaise?: number }>(
  bill: T,
  rentPaise: number
): { lineItems: Array<{ label: string; amountPaise: number }>; amountDuePaise: number } {
  const items = (bill.lineItems ?? []).map((i) => ({ ...i }));
  let idx = items.findIndex((i) => /rent/i.test(i.label));
  if (idx < 0 && items.length) idx = 0;
  if (idx < 0) items.push({ label: 'Base Rent', amountPaise: rentPaise });
  else items[idx] = { ...items[idx], amountPaise: rentPaise };
  return { lineItems: items, amountDuePaise: items.reduce((s, i) => s + (i.amountPaise || 0), 0) };
}

/** `period` shifted by `n` months (YYYY-MM). */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** "Jan 2027" for a YYYY-MM period. */
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}
