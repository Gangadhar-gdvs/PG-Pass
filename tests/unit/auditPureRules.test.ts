import { describe, it, expect } from 'vitest';
import { firstBillFor, orderBillsForPortal } from '@/lib/rentEligibility';
import { aggregateTrend } from '@/lib/analytics-math';
import type { RentRecord } from '@/types';

/**
 * Pure business rules added by the 1 Dec 2026 audit (docs/AUDIT-2026-12-01.md).
 */

describe('firstBillFor — a new resident’s first bill (P1-8)', () => {
  it('mid-month joiner is not overdue on day one: due date never precedes move-in', () => {
    // Due day 5, added on the 28th → previously "23 days overdue".
    expect(firstBillFor('2026-11', '2026-11-28', 5)).toEqual({ period: '2026-11', dueDate: '2026-11-28' });
  });

  it('move-in before the due day keeps the normal due date', () => {
    expect(firstBillFor('2026-11', '2026-11-02', 5)).toEqual({ period: '2026-11', dueDate: '2026-11-05' });
  });

  it('a future booking is billed for the move-in month, not the current month', () => {
    expect(firstBillFor('2026-11', '2026-12-01', 5)).toEqual({ period: '2026-12', dueDate: '2026-12-05' });
  });

  it('a late entry for someone already living there bills the current month', () => {
    expect(firstBillFor('2026-11', '2026-08-10', 5)).toEqual({ period: '2026-11', dueDate: '2026-11-05' });
  });

  it('handles year boundaries', () => {
    expect(firstBillFor('2026-12', '2027-01-20', 10)).toEqual({ period: '2027-01', dueDate: '2027-01-20' });
  });
});

describe('orderBillsForPortal — the bill the pass page acts on (perf P1-7)', () => {
  const bill = (period: string, status: string) => ({ id: `t_${period}`, period, status });

  it('shows the OLDEST unpaid bill up to this month first (arrears before this month)', () => {
    const out = orderBillsForPortal(
      [bill('2026-10', 'pending'), bill('2026-11', 'pending'), bill('2026-09', 'paid')],
      '2026-11'
    );
    expect(out[0].period).toBe('2026-10');
  });

  it('never fronts next month’s pre-generated bill while this month exists', () => {
    const out = orderBillsForPortal([bill('2026-12', 'pending'), bill('2026-11', 'paid')], '2026-11');
    expect(out[0].period).toBe('2026-11');
  });

  it('never fronts a cancelled bill', () => {
    const out = orderBillsForPortal([bill('2026-11', 'cancelled'), bill('2026-10', 'paid')], '2026-11');
    expect(out[0].period).toBe('2026-10');
  });

  it('a 13+ month history still fronts the current bill (unordered query used to front the oldest)', () => {
    const bills = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 9 + i, 1));
      const p = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      return bill(p, p === '2026-11' ? 'pending' : 'paid');
    });
    expect(orderBillsForPortal(bills, '2026-11')[0].period).toBe('2026-11');
  });

  it('keeps every bill (focus first, rest newest-first)', () => {
    const out = orderBillsForPortal([bill('2026-09', 'paid'), bill('2026-11', 'paid'), bill('2026-10', 'paid')], '2026-11');
    expect(out.map((b) => b.period)).toEqual(['2026-11', '2026-10', '2026-09']);
  });
});

describe('aggregateTrend ignores cancelled bills (P0-5 consumer)', () => {
  it('a cancelled bill is never "due"', () => {
    const records = [
      { period: '2026-11', status: 'paid', amountDuePaise: 800000, amountPaidPaise: 800000 },
      { period: '2026-11', status: 'cancelled', amountDuePaise: 800000, amountPaidPaise: 0 },
    ] as RentRecord[];
    const [nov] = aggregateTrend(records, ['2026-11']);
    expect(nov.duePaise).toBe(800000);
    expect(nov.collectionRate).toBe(100);
  });
});
