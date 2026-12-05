import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';

/** Admin → Upgrade Requests: each request carries the owner's name + PG, as an explicit DTO. */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/email.service', () => ({ emailService: {}, subscriptionApprovedEmail: () => ({}) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: vi.fn() } }));
vi.mock('@/lib/server/services/push.service', () => ({ pushService: { sendToUser: vi.fn() } }));

let S: typeof import('@/lib/server/services/subscriptions.service').subscriptionsService;
beforeAll(async () => {
  S = (await import('@/lib/server/services/subscriptions.service')).subscriptionsService;
}, 20_000);

const at = (iso: string) => Timestamp.fromDate(new Date(iso));

beforeEach(() => {
  db.reset();
  db.seed('owners', 'own-lakshmi', { name: 'Lakshmi Narayanan', pgName: 'Lakshmi Ladies Hostel', upiId: 'secret@ybl', currentSessionId: 's1' });
  db.seed('owners', 'own-ramesh', { name: 'Ramesh Gowda', pgName: 'Sri Sai Comforts Gents PG' });
  db.seed('subscription_requests', 'r-old', {
    ownerId: 'own-ramesh', requestedPlan: 'pro', billingCycle: 'yearly', amountPaise: 1999000,
    utrReference: '412345678901', status: 'approved', createdAt: at('2026-11-02T10:00:00Z'), reviewedAt: at('2026-11-02T12:00:00Z'),
  });
  db.seed('subscription_requests', 'r-new', {
    ownerId: 'own-lakshmi', requestedPlan: 'growth', billingCycle: 'monthly', amountPaise: 99900,
    utrReference: '678285923531', status: 'pending', createdAt: at('2026-12-05T08:00:00Z'),
  });
  db.seed('subscription_requests', 'r-gone', {
    ownerId: 'own-deleted', requestedPlan: 'growth', billingCycle: 'monthly', amountPaise: 99900,
    utrReference: '512340000001', status: 'pending', createdAt: at('2026-12-01T08:00:00Z'),
  });
});

describe('subscriptionsService.listForAdmin', () => {
  it('returns newest first with the owner name and PG name', async () => {
    const rows = await S.listForAdmin();
    expect(rows.map((r) => r.id)).toEqual(['r-new', 'r-gone', 'r-old']);
    expect(rows[0]).toEqual({
      id: 'r-new',
      ownerId: 'own-lakshmi',
      ownerName: 'Lakshmi Narayanan',
      pgName: 'Lakshmi Ladies Hostel',
      requestedPlan: 'growth',
      billingCycle: 'monthly',
      amountPaise: 99900,
      utrReference: '678285923531',
      status: 'pending',
      createdAt: '2026-12-05T08:00:00.000Z',
      reviewedAt: null,
      notes: null,
    });
    expect(rows[2]).toMatchObject({ ownerName: 'Ramesh Gowda', reviewedAt: '2026-11-02T12:00:00.000Z' });
  });

  it('an owner whose account is gone shows as unknown (null), never crashes', async () => {
    const gone = (await S.listForAdmin()).find((r) => r.id === 'r-gone')!;
    expect(gone).toMatchObject({ ownerId: 'own-deleted', ownerName: null, pgName: null });
  });

  it('never leaks owner fields beyond name + PG (no UPI, session id)', async () => {
    const json = JSON.stringify(await S.listForAdmin());
    expect(json).not.toContain('secret@ybl');
    expect(json).not.toContain('currentSessionId');
  });
});

describe('upgrade requests: one at a time, one UTR per payment, reject with a reason', () => {
  const submit = (ownerId: string, utr: string) =>
    S.submitUpgrade({ ownerId, requestedPlan: 'growth', billingCycle: 'monthly', utrReference: utr }).then(
      () => 'ok',
      (e: { statusCode?: number; code?: string }) => e.code || String(e.statusCode)
    );

  it('refuses a second request while one is pending, and a UTR already used', async () => {
    expect(await submit('own-lakshmi', '600000000001')).toBe('UPGRADE_PENDING'); // r-new is pending
    expect(await submit('own-ramesh', '412345678901')).toBe('UTR_ALREADY_USED'); // r-old approved with it
    expect(await submit('own-ramesh', '600000000002')).toBe('ok');
  });

  it('reject → the owner sees why and can send a corrected request (same UTR allowed again)', async () => {
    await S.rejectUpgrade('r-new', 'admin-1', 'No payment found for this UTR');
    expect(db.read('subscription_requests', 'r-new')).toMatchObject({ status: 'rejected', notes: 'No payment found for this UTR', reviewedBy: 'admin-1' });
    await expect(S.rejectUpgrade('r-new', 'admin-1', 'again please')).rejects.toMatchObject({ statusCode: 400 });
    await expect(S.rejectUpgrade('r-old', 'admin-1', 'x')).rejects.toMatchObject({ statusCode: 400 }); // reason too short
    const latest = await S.latestForOwner('own-lakshmi');
    expect(latest).toMatchObject({ status: 'rejected', notes: 'No payment found for this UTR', utrReference: '678285923531' });
    expect(await submit('own-lakshmi', '678285923531')).toBe('ok'); // rejected UTR may be resubmitted
    expect((await S.latestForOwner('own-lakshmi'))?.status).toBe('pending');
  });
});
