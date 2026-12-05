import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Nightly bill generation must charge the rent AGREED with each resident (it
 * can differ from the bed's list price), not silently switch to the bed rate
 * from the second month.
 */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: async () => {}, recordSystemLog: async () => null }));

const { POST } = await import('@/app/api/cron/metrics/route');
const { currentPeriodIST, shiftPeriodBy } = await import('@/lib/utils');

const call = () =>
  POST(
    new NextRequest('http://localhost/api/cron/metrics', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.CRON_SECRET || 'dev-cron-secret'}` },
    })
  );

beforeEach(() => {
  db.reset();
  db.seed('owners', 'o1', { accountStatus: 'active', rentDueDay: 5 });
  db.seed('beds', 'b1', { ownerId: 'o1', status: 'occupied', tenantId: 'agreed', rentAmountPaise: 950000, deletedAt: null });
  db.seed('beds', 'b2', { ownerId: 'o1', status: 'occupied', tenantId: 'legacy', rentAmountPaise: 750000, deletedAt: null });
  db.seed('tenants', 'agreed', { ownerId: 'o1', bedId: 'b1', name: 'Arjun', rentAmountPaise: 900000, deletedAt: null });
  db.seed('tenants', 'legacy', { ownerId: 'o1', bedId: 'b2', name: 'Kiran', deletedAt: null }); // created before rent was stored
});

describe('cron metrics: next month’s bills', () => {
  it('bills the agreed rent, and the bed rate only for residents without one', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const next = shiftPeriodBy(currentPeriodIST(), 1);
    expect(db.read('rent_records', `agreed_${next}`)).toMatchObject({ amountDuePaise: 900000, status: 'pending' });
    expect(db.read('rent_records', `legacy_${next}`)).toMatchObject({ amountDuePaise: 750000 });
  });
});

describe('editing an occupied bed’s rent revises the resident’s rent', () => {
  it('the next bills follow the new rent; an empty bed just changes its price', async () => {
    const { bedsService } = await import('@/lib/server/services/beds.service');
    await bedsService.updateBed('b1', 'o1', { rentAmountPaise: 980000 });
    expect(db.read('tenants', 'agreed')).toMatchObject({ rentAmountPaise: 980000, monthlyRent: 9800 });
    expect(db.read('beds', 'b1')).toMatchObject({ rentAmountPaise: 980000 });
    await call();
    const next = shiftPeriodBy(currentPeriodIST(), 1);
    expect(db.read('rent_records', `agreed_${next}`)).toMatchObject({ amountDuePaise: 980000 });
  });
});
