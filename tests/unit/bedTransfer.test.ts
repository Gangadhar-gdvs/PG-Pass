import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { getCurrentPeriod, shiftPeriodBy } from '@/lib/utils';

/**
 * Room / bed transfer (scale audit F1, 8 Dec 2026): a resident moves to another
 * bed in the SAME stay — linked account, pass, deposit and bill history kept.
 */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: vi.fn(async () => {}), recordSystemLog: vi.fn(async () => null) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: vi.fn(async () => {}) } }));

const { tenantsService } = await import('@/lib/server/services/tenants.service');
const NOW = getCurrentPeriod();
const NEXT = shiftPeriodBy(NOW, 1);

beforeEach(() => {
  db.reset();
  db.seed('owners', 'o1', { accountStatus: 'active' });
  db.seed('beds', 'b101', { ownerId: 'o1', propertyId: 'o1', roomNumber: '101', bedLabel: 'A', status: 'occupied', tenantId: 't1', tenantName: 'Arjun', rentAmountPaise: 800000, deletedAt: null });
  db.seed('beds', 'b204', { ownerId: 'o1', propertyId: 'p2', roomNumber: '204', bedLabel: 'B', status: 'vacant', tenantId: null, rentAmountPaise: 950000, deletedAt: null });
  db.seed('beds', 'b205', { ownerId: 'o1', propertyId: 'o1', roomNumber: '205', bedLabel: 'A', status: 'occupied', tenantId: 'tX', rentAmountPaise: 900000, deletedAt: null });
  db.seed('beds', 'other', { ownerId: 'o2', propertyId: 'o2', roomNumber: '1', bedLabel: 'A', status: 'vacant', rentAmountPaise: 100, deletedAt: null });
  db.seed('tenants', 't1', { ownerId: 'o1', propertyId: 'o1', name: 'Arjun', phone: '9000000001', bedId: 'b101', roomNumber: '101', bedLabel: 'A', rentAmountPaise: 800000, residentUid: 'u1', deletedAt: null });
  db.seed('rent_records', `t1_${NOW}`, { ownerId: 'o1', tenantId: 't1', period: NOW, status: 'pending', amountDuePaise: 800000, amountPaidPaise: 0, roomNumber: '101' });
  db.seed('rent_records', `t1_${NEXT}`, { ownerId: 'o1', tenantId: 't1', period: NEXT, status: 'pending', amountDuePaise: 800000, amountPaidPaise: 0, roomNumber: '101' });
});

describe('tenantsService.transferTenant', () => {
  it('frees the old bed, takes the new one, keeps the stay, and moves only future unpaid bills', async () => {
    const res = await tenantsService.transferTenant('t1', 'o1', { newBedId: 'b204', actorUid: 'o1', reason: 'Wanted 2-sharing' });
    expect(res).toEqual({ tenantId: 't1', bedId: 'b204', roomNumber: '204', bedLabel: 'B', rentAmountPaise: 950000 });

    expect(db.read('beds', 'b101')).toMatchObject({ status: 'vacant', tenantId: null, tenantName: null });
    expect(db.read('beds', 'b204')).toMatchObject({ status: 'occupied', tenantId: 't1', tenantName: 'Arjun' });
    const t = db.read('tenants', 't1')!;
    expect(t).toMatchObject({ bedId: 'b204', roomNumber: '204', propertyId: 'p2', rentAmountPaise: 950000, residentUid: 'u1' });
    expect(t.transferHistory).toHaveLength(1);
    expect((t.transferHistory as Array<Record<string, unknown>>)[0]).toMatchObject({ fromRoom: '101', toRoom: '204', rentBeforePaise: 800000, rentAfterPaise: 950000 });

    expect(db.read('rent_records', `t1_${NOW}`)).toMatchObject({ amountDuePaise: 800000, roomNumber: '101' }); // this month = history
    expect(db.read('rent_records', `t1_${NEXT}`)).toMatchObject({ amountDuePaise: 950000, roomNumber: '204', bedId: 'b204' });
    expect(db.all('audit_logs').some((a) => a.action === 'transfer_tenant' && a.targetId === 't1')).toBe(true);
  });

  it('keeps an agreed rent when the owner gives one', async () => {
    await tenantsService.transferTenant('t1', 'o1', { newBedId: 'b204', rentAmountPaise: 800000, actorUid: 'o1' });
    expect(db.read('tenants', 't1')?.rentAmountPaise).toBe(800000);
  });

  it('refuses an occupied bed, another owner’s bed, the same bed, and a moved-out resident — changing nothing', async () => {
    await expect(tenantsService.transferTenant('t1', 'o1', { newBedId: 'b205', actorUid: 'o1' })).rejects.toThrow(/not vacant/);
    await expect(tenantsService.transferTenant('t1', 'o1', { newBedId: 'other', actorUid: 'o1' })).rejects.toThrow(/not found/i);
    await expect(tenantsService.transferTenant('t1', 'o1', { newBedId: 'b101', actorUid: 'o1' })).rejects.toThrow(/already/);
    expect(db.read('beds', 'b101')).toMatchObject({ status: 'occupied', tenantId: 't1' });

    db.seed('tenants', 't2', { ownerId: 'o1', name: 'Gone', bedId: null, moveOutDate: '2026-11-30', deletedAt: null });
    await expect(tenantsService.transferTenant('t2', 'o1', { newBedId: 'b204', actorUid: 'o1' })).rejects.toThrow(/moved out/);
    // Tenant isolation: another owner can't move o1's resident.
    await expect(tenantsService.transferTenant('t1', 'o2', { newBedId: 'other', actorUid: 'o2' })).rejects.toThrow();
    expect(db.read('beds', 'b204')?.status).toBe('vacant');
  });
});
