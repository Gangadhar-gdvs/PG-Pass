import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { getCurrentPeriod, todayIST } from '@/lib/utils';

const fakeDb = createFakeDb();

/**
 * Local query fake over the shared FakeDb store. It adds what the admin
 * services need beyond the shared helper: `orderBy('__name__')` + `startAfter`
 * cursor pagination, plus count()/aggregate()/select(). Every query run is
 * logged so tests can assert the overview reads COUNTS, not lists.
 */
type Filter = { field: string; op: string; value: unknown };
const queryLog: Array<{ col: string; kind: 'get' | 'count' | 'aggregate' }> = [];

function matchFilter(d: Record<string, unknown>, f: Filter): boolean {
  if (!(f.field in d)) return false;
  const v = d[f.field] as string | number;
  const w = f.value as string | number;
  switch (f.op) {
    case '==':
      return v === w;
    case '<':
      return v < w;
    case '<=':
      return v <= w;
    case '>':
      return v > w;
    case '>=':
      return v >= w;
    default:
      throw new Error(`unsupported op ${f.op}`);
  }
}

function wrapQuery(
  col: string,
  filters: Filter[] = [],
  max: number | null = null,
  startAfterId?: string,
  orderField = '__name__'
) {
  const exec = () => {
    let entries = Array.from(fakeDb.col(col).entries())
      .filter(([, d]) => filters.every((f) => matchFilter(d, f)))
      .sort((a, b) =>
        orderField === '__name__'
          ? a[0].localeCompare(b[0])
          : String(a[1][orderField] ?? '').localeCompare(String(b[1][orderField] ?? ''))
      );
    if (startAfterId) {
      const idx = entries.findIndex(([id]) => id === startAfterId);
      entries = idx >= 0 ? entries.slice(idx + 1) : entries;
    }
    if (max !== null) entries = entries.slice(0, max);
    return entries.map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }) }));
  };

  const q = {
    where: (field: string, op: string, value: unknown) =>
      wrapQuery(col, [...filters, { field, op, value }], max, startAfterId, orderField),
    orderBy: (field: string) => wrapQuery(col, filters, max, startAfterId, field),
    select: () => q,
    limit: (n: number) => wrapQuery(col, filters, n, startAfterId, orderField),
    startAfter: (id: string) => wrapQuery(col, filters, max, id, orderField),
    count: () => ({
      get: async () => {
        queryLog.push({ col, kind: 'count' });
        return { data: () => ({ count: exec().length }) };
      },
    }),
    aggregate: (spec: Record<string, { aggregateType: string; _field?: string }>) => ({
      get: async () => {
        queryLog.push({ col, kind: 'aggregate' });
        const rows = exec().map((d) => d.data() as Record<string, unknown>);
        const out: Record<string, number> = {};
        for (const [key, f] of Object.entries(spec)) {
          out[key] =
            f.aggregateType === 'count'
              ? rows.length
              : rows.reduce((acc, r) => acc + (typeof r[f._field ?? ''] === 'number' ? (r[f._field ?? ''] as number) : 0), 0);
        }
        return { data: () => out };
      },
    }),
    get: async () => {
      queryLog.push({ col, kind: 'get' });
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
    queryLog.length = 0;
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
    // Moved out last month: kept as history, but not an ACTIVE resident.
    fakeDb.seed('tenants', 'ten-left', { ownerId: 'owner-active', name: 'Yash', deletedAt: null, moveOutDate: '2026-11-28' });

    const { getPlatformOverview } = await import('@/lib/server/services/adminOverview.service');
    const overview = await getPlatformOverview(50);

    expect(overview.allPgs.map((p) => p.owner.id)).toEqual(['owner-active', 'owner-stub', 'owner-suspended']);
    expect(overview.platformTotalPgs).toBe(1);
    expect(overview.platformTotalBeds).toBe(2);
    expect(overview.platformOccupiedBeds).toBe(1);
    expect(overview.platformTotalResidents).toBe(1);
    expect(overview.allPgs.find((p) => p.owner.id === 'owner-active')?.tenantsCount).toBe(1);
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
    fakeDb.seed('beds', 'b2', { ownerId: 'owner-2', status: 'occupied', deletedAt: null });
    fakeDb.seed('beds', 'b3-del', { ownerId: 'owner-2', status: 'vacant', deletedAt: '2026-11-01' });
    fakeDb.seed('tenants', 't1', { ownerId: 'owner-1', deletedAt: null });
    fakeDb.seed('tenants', 't1-left', { ownerId: 'owner-2', deletedAt: null, moveOutDate: '2026-11-28' });

    const { getPlatformOverview } = await import('@/lib/server/services/adminOverview.service');
    const page1 = await getPlatformOverview(1);

    expect(page1.allPgs).toHaveLength(1);
    expect(page1.nextCursor).toBe('owner-1');
    expect(page1.platformTotalPgs).toBe(2);
    expect(page1.platformTotalBeds).toBe(2);
    expect(page1.platformOccupiedBeds).toBe(1);
    expect(page1.platformTotalResidents).toBe(1);

    const page2 = await getPlatformOverview(1, page1.nextCursor!);
    expect(page2.allPgs.map((p) => p.owner.id)).toEqual(['owner-2']);
  });

  it('returns per-PG COUNTS only — no bed/resident/rent/staff list reads (audit F5)', async () => {
    const period = getCurrentPeriod();
    fakeDb.seed('owners', 'owner-a', { pgName: 'Asha PG', accountStatus: 'active' });
    fakeDb.seed('beds', 'a1', { ownerId: 'owner-a', status: 'occupied', tenantId: 't-a', monthlyRent: 8000, deletedAt: null });
    fakeDb.seed('beds', 'a2', { ownerId: 'owner-a', status: 'vacant', monthlyRent: 6000, deletedAt: null });
    fakeDb.seed('tenants', 't-a', { ownerId: 'owner-a', name: 'Riya', token: 'secret', deletedAt: null });
    fakeDb.seed('rent_records', `t-a_${period}`, { ownerId: 'owner-a', tenantId: 't-a', period, status: 'paid' });

    const { getPlatformOverview } = await import('@/lib/server/services/adminOverview.service');
    const overview = await getPlatformOverview(50);
    const pg = overview.allPgs[0];

    expect(pg).toMatchObject({
      totalBeds: 2,
      occupiedBeds: 1,
      vacantBeds: 1,
      tenantsCount: 1,
      totalRevenuePotential: 14000,
      occupiedPotential: 8000,
      paidRecords: 1,
      pendingRecords: 0,
    });
    // No lists (and so no resident tokens) in the overview payload.
    expect(pg).not.toHaveProperty('beds');
    expect(pg).not.toHaveProperty('tenants');
    expect(JSON.stringify(overview)).not.toContain('secret');
    // The only document LIST read is the owners page itself.
    expect(queryLog.filter((q) => q.kind === 'get').map((q) => q.col)).toEqual(['owners']);
  });
});

describe('adminOverview.getPgAdminDetail', () => {
  beforeEach(() => {
    fakeDb.reset();
    queryLog.length = 0;
  });

  it('builds explicit bed/resident DTOs with this month’s rent state and history counts', async () => {
    const period = getCurrentPeriod();
    fakeDb.seed('owners', 'own-1', { pgName: 'Lotus', name: 'Asha', phone: '9876543210', currentSessionId: 'sid' });
    fakeDb.seed('beds', 'b-paid', { ownerId: 'own-1', bedLabel: '101-A', roomNumber: '101', status: 'occupied', tenantId: 't-paid', tenantName: 'Riya', monthlyRent: 8000, deletedAt: null });
    fakeDb.seed('beds', 'b-due', { ownerId: 'own-1', bedLabel: '101-B', roomNumber: '101', status: 'occupied', tenantId: 't-due', tenantName: 'Kiran', monthlyRent: 7000, deletedAt: null });
    fakeDb.seed('beds', 'b-free', { ownerId: 'own-1', bedLabel: '102-A', roomNumber: '102', status: 'vacant', monthlyRent: 6000, deletedAt: null });
    fakeDb.seed('tenants', 't-paid', { ownerId: 'own-1', bedId: 'b-paid', name: 'Riya', phone: '9123456789', phoneLast4: '6789', token: 'tok-riya', moveInDate: '2026-01-05', deletedAt: null });
    fakeDb.seed('tenants', 't-due', { ownerId: 'own-1', bedId: 'b-due', name: 'Kiran', phone: '9000011111', phoneLast4: '1111', moveInDate: '2026-02-01', deletedAt: null });
    fakeDb.seed('tenants', 't-left', { ownerId: 'own-1', bedId: 'b-x', name: 'Anu', phone: '9000022222', moveInDate: '2025-01-01', moveOutDate: '2026-03-31', token: 'tok-anu', accountStatus: 'suspended', deletedAt: null });
    fakeDb.seed('rent_records', `t-paid_${period}`, { ownerId: 'own-1', tenantId: 't-paid', period, status: 'paid' });
    fakeDb.seed('rent_records', `t-due_${period}`, { ownerId: 'own-1', tenantId: 't-due', period, status: 'verify' });
    fakeDb.seed('expenses', 'e1', { ownerId: 'own-1', deletedAt: null });
    fakeDb.seed('expenses', 'e2', { ownerId: 'own-1', deletedAt: '2026-11-01' });
    fakeDb.seed('deposits', 'd1', { ownerId: 'own-1' });
    fakeDb.seed('staff', 's1', { ownerId: 'own-1', name: 'Suresh', permissions: ['collect_rent'], ratingAgg: { count: 2, sum: 9 } });

    const { getPgAdminDetail } = await import('@/lib/server/services/adminOverview.service');
    const detail = await getPgAdminDetail('own-1');

    expect(detail.owner?.pgName).toBe('Lotus');
    expect(detail.owner).not.toHaveProperty('currentSessionId');
    expect(detail.summary).toMatchObject({
      totalBeds: 3,
      occupiedBeds: 2,
      paidBeds: 1,
      pendingBeds: 1,
      totalCollected: 8000,
      totalPending: 7000,
      currentResidents: 2,
      movedOutResidents: 1,
    });
    expect(detail.beds.find((b) => b.id === 'b-paid')?.displayStatus).toBe('paid');
    expect(detail.beds.find((b) => b.id === 'b-due')?.displayStatus).toBe('verify');
    expect(detail.beds.find((b) => b.id === 'b-free')?.displayStatus).toBe('vacant');

    // Current residents first; moved-out last with no live portal link.
    expect(detail.residents.map((r) => r.id)).toEqual(['t-due', 't-paid', 't-left']);
    const riya = detail.residents.find((r) => r.id === 't-paid')!;
    expect(riya).toMatchObject({ rentStatus: 'paid', monthlyRent: 8000, status: 'current', portalToken: 'tok-riya' });
    // Masked phone never reveals the last 4 digits (the portal PIN).
    expect(riya.phoneMasked).toBe('9123••••••');
    expect(JSON.stringify(detail)).not.toContain('6789');
    expect(JSON.stringify(detail.residents)).not.toContain('phoneLast4');
    const anu = detail.residents.find((r) => r.id === 't-left')!;
    expect(anu).toMatchObject({ status: 'moved_out', accountStatus: 'suspended', portalToken: null, rentStatus: 'none' });

    expect(detail.history).toMatchObject({ expenses: 1, expensesRemoved: 1, deposits: 1, rentRecords: 2 });
    expect(detail.staff[0]).toMatchObject({ uid: 's1', ratingAvg: 4.5, ratingCount: 2 });
  });

  it('returns owner: null for an unknown PG without reading its lists', async () => {
    const { getPgAdminDetail } = await import('@/lib/server/services/adminOverview.service');
    const detail = await getPgAdminDetail('nope');
    expect(detail.owner).toBeNull();
    expect(detail.beds).toEqual([]);
    expect(queryLog).toHaveLength(0);
  });
});
