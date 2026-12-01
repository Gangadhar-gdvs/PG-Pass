import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { todayIST } from '@/lib/utils';

const fakeDb = createFakeDb();

function wrapQuery(col: string, filters: Array<{ field: string; value: unknown }> = [], max: number | null = null, startAfterId?: string) {
  const exec = () => {
    let entries = Array.from(fakeDb.col(col).entries())
      .filter(([, d]) => filters.every((f) => f.field in d && d[f.field] === f.value))
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (startAfterId) {
      const idx = entries.findIndex(([id]) => id === startAfterId);
      entries = idx >= 0 ? entries.slice(idx + 1) : entries;
    }
    if (max !== null) entries = entries.slice(0, max);
    return entries.map(([id, data]) => ({
      id,
      exists: true,
      data: () => ({ ...data }),
    }));
  };

  const q = {
    where: (field: string, _op: string, value: unknown) =>
      wrapQuery(col, [...filters, { field, value }], max, startAfterId),
    orderBy: () => q,
    limit: (n: number) => wrapQuery(col, filters, n, startAfterId),
    startAfter: (id: string) => wrapQuery(col, filters, max, id),
    count: () => ({
      get: async () => ({ data: () => ({ count: exec().length }) }),
    }),
    get: async () => {
      const docs = exec();
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  };
  return q;
}

vi.mock('@/lib/server/firebase-admin', () => ({
  adminDb: {
    collection: (name: string) => ({
      ...wrapQuery(name),
      doc: (id: string) => fakeDb.collection(name).doc(id),
    }),
  },
}));

describe('adminOverview.getPlatformOverview live PG & bed counts', () => {
  beforeEach(() => {
    fakeDb.reset();
  });

  it('ignores stale metrics/{today} and counts active onboarded PGs (even without accountStatus), beds, and residents live', async () => {
    // Simulate a stale 00:30 IST metrics snapshot claiming 0 PGs / 0 beds
    fakeDb.seed('metrics', todayIST(), {
      date: todayIST(),
      activeOwnersCount: 0,
      totalBedsCount: 0,
      activeResidentsCount: 0,
    });

    // 1. Pre-onboarding stub (Setup pending) -> appears in directory, NOT counted as an onboarded PG
    fakeDb.seed('owners', 'owner-stub', { currentSessionId: 'sid-stub' });

    // 2. Onboarded active PG missing accountStatus (legacy/old bug) -> MUST still be counted
    fakeDb.seed('owners', 'owner-active', {
      pgName: 'Lotus Stay',
      name: 'Asha',
      phone: '9876543210',
      upiId: 'asha@upi',
    });

    // 3. Suspended PG -> excluded from Total PGs
    fakeDb.seed('owners', 'owner-suspended', {
      pgName: 'Old Hostel',
      accountStatus: 'suspended',
    });

    // Active + soft-deleted beds
    fakeDb.seed('beds', 'bed-1', { ownerId: 'owner-active', status: 'occupied', monthlyRent: 8000, deletedAt: null });
    fakeDb.seed('beds', 'bed-2', { ownerId: 'owner-active', status: 'vacant', monthlyRent: 7000, deletedAt: null });
    fakeDb.seed('beds', 'bed-del', { ownerId: 'owner-active', status: 'vacant', monthlyRent: 7000, deletedAt: '2026-11-01' });

    // Active + deleted tenants
    fakeDb.seed('tenants', 'ten-1', { ownerId: 'owner-active', name: 'Riya', deletedAt: null });
    fakeDb.seed('tenants', 'ten-del', { ownerId: 'owner-active', name: 'Former', deletedAt: '2026-11-01' });

    const { getPlatformOverview } = await import('@/lib/server/services/adminOverview.service');
    const overview = await getPlatformOverview(50);

    expect(overview.allPgs.map((p) => p.owner.id)).toEqual(['owner-active', 'owner-stub', 'owner-suspended']);
    expect(overview.platformTotalPgs).toBe(1);
    expect(overview.platformTotalBeds).toBe(2);
    expect(overview.platformTotalResidents).toBe(1);
    expect(overview.nextCursor).toBeNull();
  });

  it('uses live count() aggregations (excluding deleted beds) when owners are paginated across pages', async () => {
    fakeDb.seed('metrics', todayIST(), {
      date: todayIST(),
      activeOwnersCount: 99,
      totalBedsCount: 999,
      activeResidentsCount: 999,
    });

    fakeDb.seed('owners', 'owner-1', { pgName: 'PG 1', accountStatus: 'active' });
    fakeDb.seed('owners', 'owner-2', { pgName: 'PG 2', accountStatus: 'active' });
    fakeDb.seed('beds', 'b1', { ownerId: 'owner-1', status: 'vacant', deletedAt: null });
    fakeDb.seed('beds', 'b2', { ownerId: 'owner-2', status: 'vacant', deletedAt: null });
    fakeDb.seed('beds', 'b3-del', { ownerId: 'owner-2', status: 'vacant', deletedAt: '2026-11-01' });
    fakeDb.seed('tenants', 't1', { ownerId: 'owner-1', deletedAt: null });

    const { getPlatformOverview } = await import('@/lib/server/services/adminOverview.service');
    const page1 = await getPlatformOverview(1);

    expect(page1.allPgs).toHaveLength(1);
    expect(page1.nextCursor).toBe('owner-1');
    expect(page1.platformTotalPgs).toBe(2);
    expect(page1.platformTotalBeds).toBe(2);
    expect(page1.platformTotalResidents).toBe(1);
  });
});
