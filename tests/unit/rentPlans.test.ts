import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';
import { getCurrentPeriod } from '@/lib/utils';
import { addMonths, rentForPeriod, withBaseRent } from '@/lib/rentPlan';

/**
 * Roadmap (8 Dec 2026): rent revision + advance rent. In-memory Firestore.
 */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: vi.fn(async () => {}), recordSystemLog: vi.fn(async () => null) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: vi.fn(async () => {}) } }));

const { tenantsService } = await import('@/lib/server/services/tenants.service');
const { rentService } = await import('@/lib/server/services/rent.service');
const { runRentGeneration } = await import('@/lib/server/services/rentGeneration.service');

const NOW = getCurrentPeriod();
const M1 = addMonths(NOW, 1);
const M2 = addMonths(NOW, 2);
const M3 = addMonths(NOW, 3);

const bill = (period: string, extra: Record<string, unknown> = {}) =>
  db.seed('rent_records', `t1_${period}`, {
    id: `t1_${period}`,
    ownerId: 'o1',
    propertyId: 'o1',
    tenantId: 't1',
    period,
    status: 'pending',
    lineItems: [{ label: 'Base Rent', amountPaise: 800000 }],
    amountDuePaise: 800000,
    amountPaidPaise: 0,
    ...extra,
  });

beforeEach(() => {
  db.reset();
  db.seed('owners', 'o1', { accountStatus: 'active', rentDueDay: 5, nextReceiptSeq: 10 });
  db.seed('properties', 'o1', { ownerId: 'o1', nextReceiptSeq: 10 });
  db.seed('beds', 'b1', { ownerId: 'o1', propertyId: 'o1', roomNumber: '101', bedLabel: 'A', status: 'occupied', tenantId: 't1', rentAmountPaise: 800000, deletedAt: null });
  db.seed('tenants', 't1', { ownerId: 'o1', propertyId: 'o1', name: 'Arjun', bedId: 'b1', roomNumber: '101', bedLabel: 'A', rentAmountPaise: 800000, deletedAt: null, updatedAt: Timestamp.now() });
});

describe('rent plan helpers', () => {
  it('rentForPeriod uses the scheduled rent from its month on', () => {
    const t = { rentAmountPaise: 800000, scheduledRent: { effectivePeriod: M2, amountPaise: 900000 } };
    expect(rentForPeriod(t, M1)).toBe(800000);
    expect(rentForPeriod(t, M2)).toBe(900000);
    expect(rentForPeriod(t, M3)).toBe(900000);
    expect(rentForPeriod({}, M1)).toBeUndefined();
  });
  it('withBaseRent changes only the rent line and keeps utility shares', () => {
    const out = withBaseRent({ lineItems: [{ label: 'Base Rent', amountPaise: 800000 }, { label: 'Electricity', amountPaise: 45000 }] }, 900000);
    expect(out).toEqual({ lineItems: [{ label: 'Base Rent', amountPaise: 900000 }, { label: 'Electricity', amountPaise: 45000 }], amountDuePaise: 945000 });
    expect(withBaseRent({}, 500000).amountDuePaise).toBe(500000);
  });
  it('addMonths crosses year ends', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(addMonths('2026-11', 14)).toBe('2028-01');
  });
});

describe('tenantsService.reviseRent', () => {
  it('a revision from a future month is scheduled; unpaid bills from then on follow, paid ones are kept', async () => {
    bill(M1);
    bill(M2, { lineItems: [{ label: 'Base Rent', amountPaise: 800000 }, { label: 'Electricity', amountPaise: 50000 }], amountDuePaise: 850000 });
    bill(M3, { status: 'paid', amountPaidPaise: 800000 });
    const res = await tenantsService.reviseRent('t1', 'o1', { amountPaise: 900000, effectivePeriod: M2, reason: 'Annual hike', actorUid: 'o1' });
    expect(res).toMatchObject({ scheduled: true, updatedBills: 1, keptBills: 1 });

    const t = db.read('tenants', 't1')!;
    expect(t.rentAmountPaise).toBe(800000); // unchanged until M2
    expect(t.scheduledRent).toEqual({ effectivePeriod: M2, amountPaise: 900000 });
    expect((t.rentHistory as Array<Record<string, unknown>>)[0]).toMatchObject({ kind: 'revision', fromPaise: 800000, toPaise: 900000, reason: 'Annual hike' });
    expect(db.read('rent_records', `t1_${M1}`)?.amountDuePaise).toBe(800000);
    expect(db.read('rent_records', `t1_${M2}`)?.amountDuePaise).toBe(950000); // 9000 + electricity kept
    expect(db.read('rent_records', `t1_${M3}`)?.amountDuePaise).toBe(800000); // paid = history
  });

  it('a revision from this month changes the rent now', async () => {
    bill(NOW);
    const res = await tenantsService.reviseRent('t1', 'o1', { amountPaise: 750000, effectivePeriod: NOW, actorUid: 'o1' });
    expect(res.scheduled).toBe(false);
    expect(db.read('tenants', 't1')).toMatchObject({ rentAmountPaise: 750000, scheduledRent: null });
    expect(db.read('rent_records', `t1_${NOW}`)?.amountDuePaise).toBe(750000);
  });

  it('refuses past months, > 12 months ahead and a moved-out resident', async () => {
    await expect(tenantsService.reviseRent('t1', 'o1', { amountPaise: 1, effectivePeriod: addMonths(NOW, -1), actorUid: 'o1' })).rejects.toThrow(/this month or later/);
    await expect(tenantsService.reviseRent('t1', 'o1', { amountPaise: 1, effectivePeriod: addMonths(NOW, 13), actorUid: 'o1' })).rejects.toThrow(/12 months/);
    db.seed('tenants', 't2', { ownerId: 'o1', name: 'Gone', moveOutDate: '2026-01-01', deletedAt: null });
    await expect(tenantsService.reviseRent('t2', 'o1', { amountPaise: 1, effectivePeriod: NOW, actorUid: 'o1' })).rejects.toThrow(/not living here/);
    await expect(tenantsService.reviseRent('t1', 'o2', { amountPaise: 1, effectivePeriod: NOW, actorUid: 'o2' })).rejects.toThrow();
  });

  it('the nightly job bills the scheduled rent from its month', async () => {
    await tenantsService.reviseRent('t1', 'o1', { amountPaise: 900000, effectivePeriod: M1, actorUid: 'o1' });
    await runRentGeneration({ nextPeriod: M1, todayIst: '2026-12-09', hasTime: () => true });
    expect(db.read('rent_records', `t1_${M1}`)).toMatchObject({ amountDuePaise: 900000, status: 'pending' });
  });
});

describe('rentService.recordAdvance', () => {
  it('settles the open bill and creates the next months already paid, one receipt each', async () => {
    bill(NOW, { amountPaidPaise: 300000 }); // part-paid this month
    const res = await rentService.recordAdvance('o1', 't1', { months: 3, paymentReference: 'UPI 123', actorUid: 'o1' });
    expect(res.periods).toEqual([NOW, M1, M2]);
    expect(res.firstReceipt).toBe(11);
    expect(res.totalPaise).toBe(500000 + 800000 + 800000);
    expect(db.read('rent_records', `t1_${NOW}`)).toMatchObject({ status: 'paid', amountPaidPaise: 800000, receiptNumber: 11 });
    expect(db.read('rent_records', `t1_${M1}`)).toMatchObject({ status: 'paid', prepaid: true, receiptNumber: 12, paymentReference: 'UPI 123' });
    expect(db.read('rent_records', `t1_${M2}`)).toMatchObject({ status: 'paid', receiptNumber: 13 });
    expect(db.read('properties', 'o1')?.nextReceiptSeq).toBe(13);

    // The nightly job never overwrites a prepaid month.
    await runRentGeneration({ nextPeriod: M1, todayIst: '2026-12-09', hasTime: () => true });
    expect(db.read('rent_records', `t1_${M1}`)?.status).toBe('paid');
  });

  it('skips months already paid and uses a scheduled revision', async () => {
    bill(NOW, { status: 'paid', amountPaidPaise: 800000 });
    db.seed('tenants', 't1', { ...db.read('tenants', 't1')!, scheduledRent: { effectivePeriod: M2, amountPaise: 900000 } });
    const res = await rentService.recordAdvance('o1', 't1', { months: 2, actorUid: 'o1' });
    expect(res.periods).toEqual([M1, M2]);
    expect(res.totalPaise).toBe(800000 + 900000);
  });

  it('refuses a month waiting for the owner to verify, and writes nothing', async () => {
    bill(M1, { status: 'verify' });
    await expect(rentService.recordAdvance('o1', 't1', { months: 3, actorUid: 'o1' })).rejects.toThrow(/confirm or reject/);
    expect(db.read('rent_records', `t1_${NOW}`)).toBeUndefined();
    expect(db.read('properties', 'o1')?.nextReceiptSeq).toBe(10);
  });

  it('move-out reports months paid in advance after it, so the owner can refund', async () => {
    await rentService.recordAdvance('o1', 't1', { months: 3, actorUid: 'o1' });
    const out = await tenantsService.moveOutTenant('t1', 'o1', { moveOutDate: `${NOW}-28` });
    expect(out.settlement.prepaidAfterMoveOut).toEqual({ months: [M1, M2], amountPaise: 1600000 });
    expect(db.read('rent_records', `t1_${M1}`)?.status).toBe('paid'); // never cancelled or deleted
  });
});

describe('code-review fixes (9 Dec 2026)', async () => {
  const { bedsService } = await import('@/lib/server/services/beds.service');

  it('a schedule that already started is folded in, not lost, when a new one is scheduled', async () => {
    db.seed('tenants', 't1', { ...db.read('tenants', 't1')!, scheduledRent: { effectivePeriod: NOW, amountPaise: 850000 } });
    await tenantsService.reviseRent('t1', 'o1', { amountPaise: 900000, effectivePeriod: M3, actorUid: 'o1' });
    expect(db.read('tenants', 't1')).toMatchObject({ rentAmountPaise: 850000, scheduledRent: { effectivePeriod: M3, amountPaise: 900000 } });
    await runRentGeneration({ nextPeriod: M1, todayIst: '2026-12-09', hasTime: () => true });
    expect(db.read('rent_records', `t1_${M1}`)?.amountDuePaise).toBe(850000); // the started increase still applies
  });

  it('replacing a pending schedule puts the months it had raised back to the current rent', async () => {
    bill(M1);
    bill(M2);
    await tenantsService.reviseRent('t1', 'o1', { amountPaise: 850000, effectivePeriod: M1, actorUid: 'o1' });
    expect(db.read('rent_records', `t1_${M1}`)?.amountDuePaise).toBe(850000);
    await tenantsService.reviseRent('t1', 'o1', { amountPaise: 900000, effectivePeriod: M2, actorUid: 'o1' });
    expect(db.read('rent_records', `t1_${M1}`)?.amountDuePaise).toBe(800000);
    expect(db.read('rent_records', `t1_${M2}`)?.amountDuePaise).toBe(900000);
  });

  it('advance rent: a retry with the same key pays nothing twice; receipts have no gaps', async () => {
    bill(NOW, { receiptNumber: 5 }); // re-opened after a reversal — keeps its receipt
    const a = await rentService.recordAdvance('o1', 't1', { months: 2, actorUid: 'o1', idempotencyKey: 'key-12345678' });
    const b = await rentService.recordAdvance('o1', 't1', { months: 2, actorUid: 'o1', idempotencyKey: 'key-12345678' });
    expect(b).toEqual(a);
    expect(db.read('rent_records', `t1_${NOW}`)?.receiptNumber).toBe(5);
    expect(db.read('rent_records', `t1_${M1}`)?.receiptNumber).toBe(11);
    expect(db.read('properties', 'o1')?.nextReceiptSeq).toBe(11); // reserved 1, used 1
    expect(db.read('rent_records', `t1_${M2}`)).toBeUndefined(); // not paid again
  });

  it('the nightly job never overwrites a bill created meanwhile', async () => {
    bill(M1, { status: 'paid', amountPaidPaise: 800000, receiptNumber: 9 });
    await runRentGeneration({ nextPeriod: M1, todayIst: '2026-12-09', hasTime: () => true });
    expect(db.read('rent_records', `t1_${M1}`)).toMatchObject({ status: 'paid', receiptNumber: 9 });
  });

  it("a new price on an occupied bed moves the resident's unpaid bills from next month", async () => {
    bill(NOW);
    bill(M1);
    await bedsService.updateBed('b1', 'o1', { rentAmountPaise: 870000 });
    expect(db.read('rent_records', `t1_${NOW}`)?.amountDuePaise).toBe(800000);
    expect(db.read('rent_records', `t1_${M1}`)?.amountDuePaise).toBe(870000);
    expect(db.read('tenants', 't1')?.rentAmountPaise).toBe(870000);
  });

  it('move-out reports part-paid future months for refund too', async () => {
    bill(M1, { amountPaidPaise: 300000 });
    const out = await tenantsService.moveOutTenant('t1', 'o1', { moveOutDate: `${NOW}-28` });
    expect(out.settlement.prepaidAfterMoveOut).toEqual({ months: [M1], amountPaise: 300000 });
  });
});
