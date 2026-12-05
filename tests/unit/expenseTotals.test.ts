import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

/** Monthly expense total must cover EVERY active expense, not just the first page of 100. */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));

const { expensesService } = await import('@/lib/server/services/expenses.service');

beforeEach(() => {
  db.reset();
  // 150 grocery entries of ₹200 in December + one deleted + one in November + another PG's.
  for (let i = 0; i < 150; i++) {
    db.seed('expenses', `e${i}`, { ownerId: 'o1', period: '2026-12', date: '2026-12-03', amountPaise: 20000, deletedAt: null });
  }
  db.seed('expenses', 'gone', { ownerId: 'o1', period: '2026-12', date: '2026-12-04', amountPaise: 999900, deletedAt: '2026-12-04' });
  db.seed('expenses', 'nov', { ownerId: 'o1', period: '2026-11', date: '2026-11-30', amountPaise: 50000, deletedAt: null });
  db.seed('expenses', 'other', { ownerId: 'o2', period: '2026-12', date: '2026-12-03', amountPaise: 70000, deletedAt: null });
});

describe('expensesService.totalForPeriod', () => {
  it('sums all 150 active expenses of the month (₹30,000), not just the first 100', async () => {
    expect(await expensesService.totalForPeriod('o1', '2026-12')).toBe(150 * 20000);
    expect((await expensesService.listByPeriod('o1', '2026-12')).length).toBe(100); // the list stays one page
  });
  it('excludes deleted expenses, other months and other PGs', async () => {
    expect(await expensesService.totalForPeriod('o1', '2026-11')).toBe(50000);
    expect(await expensesService.totalForPeriod('o2', '2026-12')).toBe(70000);
  });
});
