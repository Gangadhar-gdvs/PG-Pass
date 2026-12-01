import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';
import { getCurrentPeriod, shiftPeriodBy } from '@/lib/utils';

/**
 * Service-level regression tests for the 1 Dec 2026 audit fixes
 * (docs/AUDIT-2026-12-01.md). In-memory Firestore; Auth + side channels mocked.
 */

const db = createFakeDb();
const auth = {
  getUserByEmail: vi.fn(),
  createUser: vi.fn(),
  getUser: vi.fn(),
  setCustomUserClaims: vi.fn(async () => {}),
  generatePasswordResetLink: vi.fn(async () => 'https://reset.example/link'),
  revokeRefreshTokens: vi.fn(async () => {}),
};
const verifyPortalSession = vi.fn();

vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: auth }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({
  recordEvent: vi.fn(async () => {}),
  recordSystemLog: vi.fn(async () => {}),
}));
vi.mock('@/lib/server/services/userNotifications.service', () => ({
  userNotificationsService: { createForUser: vi.fn(async () => {}) },
}));
vi.mock('@/lib/server/security/portalAuth', () => ({ verifyPortalSession }));

type Svc = {
  beds: typeof import('@/lib/server/services/beds.service').bedsService;
  tenants: typeof import('@/lib/server/services/tenants.service').tenantsService;
  rent: typeof import('@/lib/server/services/rent.service').rentService;
  staff: typeof import('@/lib/server/services/staff.service').staffService;
  residents: typeof import('@/lib/server/services/residents.service').residentsService;
  reviews: typeof import('@/lib/server/services/reviews.service').reviewsService;
  session: typeof import('@/lib/server/auth/sessionRegistry');
  cityCaseVariants: typeof import('@/lib/server/services/discovery.service').cityCaseVariants;
};
let S: Svc;

beforeAll(async () => {
  S = {
    beds: (await import('@/lib/server/services/beds.service')).bedsService,
    tenants: (await import('@/lib/server/services/tenants.service')).tenantsService,
    rent: (await import('@/lib/server/services/rent.service')).rentService,
    staff: (await import('@/lib/server/services/staff.service')).staffService,
    residents: (await import('@/lib/server/services/residents.service')).residentsService,
    reviews: (await import('@/lib/server/services/reviews.service')).reviewsService,
    session: await import('@/lib/server/auth/sessionRegistry'),
    cityCaseVariants: (await import('@/lib/server/services/discovery.service')).cityCaseVariants,
  };
}, 20_000);

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
});

const status = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: { statusCode?: number }) => e?.statusCode ?? 'error'
  );

describe('P0-4 batch bed creation never clobbers live beds', () => {
  it('keeps an occupied bed, revives a deleted one, creates a new one', async () => {
    db.seed('owners', 'o1', { maxBeds: 20 });
    db.seed('beds', 'o1_101_101-A', {
      ownerId: 'o1', status: 'occupied', tenantId: 't1', rentAmountPaise: 500000, deletedAt: null,
    });
    db.seed('beds', 'o1_101_101-B', { ownerId: 'o1', status: 'vacant', deletedAt: Timestamp.now() });

    const out = await S.beds.createBedsBatch('o1', [
      { roomNumber: '101', bedLabel: '101-A', rentAmountPaise: 100 },
      { roomNumber: '101', bedLabel: '101-B', rentAmountPaise: 700000 },
      { roomNumber: '102', bedLabel: '102-A', rentAmountPaise: 700000 },
    ]);

    expect(out).toEqual({ count: 2, kept: 1 });
    const a = db.read('beds', 'o1_101_101-A')!;
    expect(a.status).toBe('occupied');
    expect(a.tenantId).toBe('t1');
    expect(a.rentAmountPaise).toBe(500000);
    expect(db.read('beds', 'o1_101_101-B')?.deletedAt).toBeNull();
    expect(db.read('beds', 'o1_102_102-A')?.status).toBe('vacant');
  });

  it('counts only NEW beds against the plan (no double-count of existing ids)', async () => {
    db.seed('owners', 'o1', { maxBeds: 2 });
    db.seed('beds', 'o1_101_101-A', { ownerId: 'o1', status: 'occupied', tenantId: 't1', deletedAt: null });
    const ok = await S.beds.createBedsBatch('o1', [
      { roomNumber: '101', bedLabel: '101-A', rentAmountPaise: 1 },
      { roomNumber: '102', bedLabel: '102-A', rentAmountPaise: 1 },
    ]);
    expect(ok.count).toBe(1);
    expect(
      await status(S.beds.createBedsBatch('o1', [{ roomNumber: '103', bedLabel: '103-A', rentAmountPaise: 1 }]))
    ).toBe(403);
  });
});

describe('P0-3 restore cannot target another owner’s bed', () => {
  it('404s on a foreign bed and leaves it untouched', async () => {
    db.seed('tenants', 'tA', { ownerId: 'oA', name: 'A', phone: '9876543210', bedId: 'oA_101_101-A', deletedAt: Timestamp.now() });
    db.seed('beds', 'oB_101_101-A', { ownerId: 'oB', status: 'vacant', deletedAt: null });
    expect(await status(S.tenants.restoreTenant('tA', 'oA', 'oB_101_101-A'))).toBe(404);
    expect(db.read('beds', 'oB_101_101-A')?.status).toBe('vacant');
    expect(db.read('beds', 'oB_101_101-A')?.tenantId).toBeUndefined();
  });
});

describe('P0-5 move-out / delete cancel bills that were never owed', () => {
  const current = getCurrentPeriod();
  const next = shiftPeriodBy(current, 1);

  function seedResident(bedTenant = 't1') {
    db.seed('owners', 'o1', {});
    db.seed('tenants', 't1', {
      ownerId: 'o1', name: 'Ravi', phone: '9876543210', bedId: 'b1', bedLabel: '101-A',
      depositPaidPaise: 500000, deletedAt: null,
    });
    db.seed('beds', 'b1', { ownerId: 'o1', status: 'occupied', tenantId: bedTenant, deletedAt: null });
    db.seed('rent_records', `t1_${current}`, { ownerId: 'o1', tenantId: 't1', period: current, status: 'pending', amountDuePaise: 800000, amountPaidPaise: 0 });
    db.seed('rent_records', `t1_${next}`, { ownerId: 'o1', tenantId: 't1', period: next, status: 'pending', amountDuePaise: 800000, amountPaidPaise: 0 });
  }

  it('move-out cancels next month’s pre-bill, keeps this month, settles the deposit', async () => {
    seedResident();
    await S.tenants.moveOutTenant('t1', 'o1', {
      moveOutDate: `${current}-15`, refundPaise: 300000, depositDeductionsPaise: 50000,
    });
    expect(db.read('rent_records', `t1_${next}`)).toMatchObject({ status: 'cancelled', cancelReason: 'moved_out' });
    expect(db.read('rent_records', `t1_${current}`)?.status).toBe('pending');
    expect(db.read('tenants', 't1')?.depositPaidPaise).toBe(150000);
    expect(db.read('beds', 'b1')?.status).toBe('vacant');
  });

  it('move-out does not free a bed that now belongs to someone else', async () => {
    seedResident('t2');
    await S.tenants.moveOutTenant('t1', 'o1', { moveOutDate: `${current}-15` });
    expect(db.read('beds', 'b1')).toMatchObject({ status: 'occupied', tenantId: 't2' });
  });

  it('refund + deductions above the held deposit are rejected', async () => {
    seedResident();
    expect(await status(S.tenants.moveOutTenant('t1', 'o1', { moveOutDate: `${current}-15`, refundPaise: 600000 }))).toBe(400);
  });

  it('soft-delete cancels from this month on; restore re-opens them', async () => {
    seedResident();
    await S.tenants.softDeleteTenant('t1', 'o1', 'o1');
    expect(db.read('rent_records', `t1_${current}`)).toMatchObject({ status: 'cancelled', cancelReason: 'resident_removed' });
    await S.tenants.restoreTenant('t1', 'o1');
    expect(db.read('rent_records', `t1_${current}`)?.status).toBe('pending');
    expect(db.read('beds', 'b1')).toMatchObject({ status: 'occupied', tenantId: 't1' });
  });
});

describe('Rent state fixes', () => {
  beforeEach(() => {
    db.seed('owners', 'o1', { nextReceiptSeq: 0 });
  });

  it('P1-9 reversal restores the part-payment made before settlement', async () => {
    db.seed('rent_records', 'r1', { ownerId: 'o1', propertyId: 'o1', tenantId: 't1', status: 'pending', amountDuePaise: 1000000, amountPaidPaise: 400000 });
    const paid = await S.rent.confirmRent('o1', 'r1', 'o1', { skipNotify: true });
    expect(paid.amountPaidPaise).toBe(1000000);
    await S.rent.reverseRent('o1', 'r1', 'Recorded by mistake', 'o1');
    expect(db.read('rent_records', 'r1')).toMatchObject({ status: 'pending', amountPaidPaise: 400000 });
  });

  it('a re-confirmed bill keeps the receipt number already issued', async () => {
    db.seed('rent_records', 'r1', { ownerId: 'o1', propertyId: 'o1', tenantId: 't1', status: 'pending', amountDuePaise: 1000, amountPaidPaise: 0 });
    const first = await S.rent.confirmRent('o1', 'r1', 'o1', { skipNotify: true });
    await S.rent.reverseRent('o1', 'r1', 'Wrong resident tapped', 'o1');
    const again = await S.rent.confirmRent('o1', 'r1', 'o1', { skipNotify: true });
    expect(again.receiptNumber).toBe(first.receiptNumber);
  });

  it('cancelled bills cannot be paid, part-paid or claimed', async () => {
    db.seed('rent_records', 'r1', { ownerId: 'o1', tenantId: 't1', status: 'cancelled', amountDuePaise: 1000, amountPaidPaise: 0 });
    expect(await status(S.rent.confirmRent('o1', 'r1', 'o1', { skipNotify: true }))).toBe(400);
    expect(await status(S.rent.recordPartialPayment('o1', 'r1', 'o1', { amountPaise: 100 }))).toBe(400);
  });

  it('bulk confirm keeps the resident’s own UTR', async () => {
    db.seed('rent_records', 'r1', { ownerId: 'o1', propertyId: 'o1', tenantId: 't1', status: 'verify', amountDuePaise: 1000, amountPaidPaise: 0, paymentReference: '412345678901' });
    await S.rent.bulkConfirm('o1', ['r1'], 'o1');
    expect(db.read('rent_records', 'r1')?.paymentReference).toBe('412345678901');
  });

  it('P1-7 overdue = past due date with a balance (not next month’s pre-bill)', async () => {
    db.seed('rent_records', 'late', { ownerId: 'o1', status: 'pending', dueDate: '2026-11-05', amountDuePaise: 1000, amountPaidPaise: 0 });
    db.seed('rent_records', 'notYet', { ownerId: 'o1', status: 'pending', dueDate: '2026-12-05', amountDuePaise: 1000, amountPaidPaise: 0 });
    db.seed('rent_records', 'paid', { ownerId: 'o1', status: 'paid', dueDate: '2026-10-05', amountDuePaise: 1000, amountPaidPaise: 1000 });
    db.seed('rent_records', 'gone', { ownerId: 'o1', status: 'cancelled', dueDate: '2026-10-05', amountDuePaise: 1000, amountPaidPaise: 0 });
    const rows = await S.rent.getDefaulters('o1', '2026-12-01');
    expect(rows.map((r) => r.id)).toEqual(['late']);
    expect(rows[0].daysOverdue).toBe(26);
  });
});

describe('P0-2 staff invite cannot hijack an existing account', () => {
  beforeEach(() => db.seed('owners', 'o1', { maxStaff: 3 }));

  it('refuses another user’s account and never mints a reset link for it', async () => {
    auth.getUserByEmail.mockResolvedValue({ uid: 'victim', customClaims: {} });
    expect(await status(S.staff.inviteStaff('o1', { name: 'Warden', email: 'owner-b@example.com', phone: '9876543210' }, 'o1'))).toBe(409);
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    expect(auth.generatePasswordResetLink).not.toHaveBeenCalled();
  });

  it('refuses an admin account', async () => {
    auth.getUserByEmail.mockResolvedValue({ uid: 'adm', customClaims: { admin: true } });
    expect(await status(S.staff.inviteStaff('o1', { name: 'X', email: 'admin@example.com', phone: '9876543210' }, 'o1'))).toBe(409);
  });

  it('a brand-new account gets a setup link', async () => {
    auth.getUserByEmail.mockRejectedValue({ code: 'auth/user-not-found' });
    auth.createUser.mockResolvedValue({ uid: 's1' });
    const out = await S.staff.inviteStaff('o1', { name: 'Warden', email: 'new@example.com', phone: '9876543210' }, 'o1');
    expect(out.setupLink).toBe('https://reset.example/link');
  });

  it('re-inviting this owner’s own revoked warden works, without a reset link', async () => {
    db.seed('staff', 's2', { ownerId: 'o1', accountStatus: 'revoked' });
    auth.getUserByEmail.mockResolvedValue({ uid: 's2', customClaims: { suspended: true } });
    const out = await S.staff.inviteStaff('o1', { name: 'Back', email: 's2@example.com', phone: '9876543210' }, 'o1');
    expect(out.id).toBe('s2');
    expect(out.setupLink).toBeUndefined();
  });

  it('reactivation enforces the staff seat limit', async () => {
    db.seed('owners', 'o1', { maxStaff: 1 });
    db.seed('staff', 's1', { ownerId: 'o1', accountStatus: 'suspended' });
    db.seed('staff', 's2', { ownerId: 'o1', accountStatus: 'active' });
    expect(await status(S.staff.updateStaffStatus('s1', 'o1', 'active', 'o1'))).toBe(403);
  });
});

describe('P1-4 logout tombstone', () => {
  it('logout kills every old cookie but reads as "no active session" for login', async () => {
    db.seed('owners', 'u1', {});
    await S.session.setActiveSession('owner', 'u1', 'sidA');
    expect(await S.session.isSessionCurrent('owner', 'u1', 'sidA')).toBe(true);
    await S.session.clearActiveSession('owner', 'u1');
    expect(await S.session.isSessionCurrent('owner', 'u1', 'sidA')).toBe(false);
    expect(await S.session.getActiveSessionId('owner', 'u1')).toBeNull();
  });

  it('a never-tracked account is not locked out', async () => {
    db.seed('owners', 'u2', {});
    expect(await S.session.isSessionCurrent('owner', 'u2', 'anything')).toBe(true);
  });
});

describe('P0-1 resident access is linked PER STAY — never by phone', () => {
  beforeEach(() => {
    db.seed('residents', 'r1', { phone: '9876543210' });
    db.seed('tenants', 't1', { ownerId: 'o1', phone: '9876543210', name: 'Ravi' });
  });

  it('a typed phone links nothing: no stays, no access, no notifications', async () => {
    expect(await S.residents.myTenancies('r1')).toEqual([]);
    expect(await status(S.residents.assertOwnTenant('r1', 't1'))).toBe(403);
    expect(await S.residents.uidForTenant({ residentUid: null })).toBeNull();
    expect(await S.residents.emailForTenant({ residentUid: null })).toBeNull();
  });

  it('proving a pass links THAT stay to the account', async () => {
    verifyPortalSession.mockResolvedValue({ tenantId: 't1', ownerId: 'o1', tokenHash: 'h' });
    await S.residents.linkWithPass('r1', 'token', '3210');
    expect(db.read('tenants', 't1')?.residentUid).toBe('r1');
    expect((await S.residents.myTenancies('r1')).map((t) => t.id)).toEqual(['t1']);
    await expect(S.residents.assertOwnTenant('r1', 't1')).resolves.toMatchObject({ id: 't1' });
  });

  it('REGRESSION: a pass for one stay never reveals the same phone’s stays at OTHER PGs', async () => {
    // Attacker-owned PG creates a stay under the victim's number → attacker
    // links that pass. The victim's real stay elsewhere must stay invisible.
    db.seed('tenants', 'victimStay', { ownerId: 'oVictimPG', phone: '9876543210', name: 'Victim' });
    db.seed('tenants', 'bait', { ownerId: 'oAttacker', phone: '9876543210', name: 'Victim' });
    verifyPortalSession.mockResolvedValue({ tenantId: 'bait', ownerId: 'oAttacker', tokenHash: 'h' });
    await S.residents.linkWithPass('r1', 'token', '3210');
    expect((await S.residents.myTenancies('r1')).map((t) => t.id)).toEqual(['bait']);
    expect(await status(S.residents.assertOwnTenant('r1', 'victimStay'))).toBe(403);
    expect(await S.residents.uidForTenant({ residentUid: db.read('tenants', 'victimStay')?.residentUid as string })).toBeNull();
  });

  it('a stay already linked to another account cannot be claimed', async () => {
    db.seed('tenants', 't1', { ownerId: 'o1', phone: '9876543210', name: 'Ravi', residentUid: 'someoneElse' });
    verifyPortalSession.mockResolvedValue({ tenantId: 't1', ownerId: 'o1', tokenHash: 'h' });
    expect(await status(S.residents.linkWithPass('r1', 'token', '3210'))).toBe(409);
    expect(db.read('tenants', 't1')?.residentUid).toBe('someoneElse');
  });

  it('a wrong PIN surfaces as 400 (not a session-expiry 401)', async () => {
    const { AppError } = await import('@/lib/server/api/withErrorHandler');
    verifyPortalSession.mockRejectedValue(new AppError(401, 'Incorrect PIN. 4 attempt(s) remaining.'));
    expect(await status(S.residents.linkWithPass('r1', 'token', '0000'))).toBe(400);
  });

  it('an onboarded owner cannot be converted into a resident', async () => {
    db.seed('owners', 'ownerX', { pgName: 'Lotus PG', accountStatus: 'active' });
    auth.getUser.mockResolvedValue({ customClaims: {} });
    expect(await status(S.residents.register('ownerX', { name: 'Owner', phone: '9123456780' }))).toBe(403);
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
  });
});

describe('P1-5 reviews are tied to the property’s real owner', () => {
  it('rejects pairing one PG’s ownerId with another PG’s propertyId', async () => {
    db.seed('properties', 'pY', { ownerId: 'oY' });
    const out = status(
      S.reviews.submitPgReview({
        reviewerUid: 'r1', reviewerRole: 'resident', reviewerName: '', ownerId: 'oX', propertyId: 'pY', rating: 1,
      })
    );
    expect(await out).toBe(404);
  });
});

describe('Discovery city matching (user report: "existing PGs not showing")', () => {
  it('matches common spellings of the typed city', () => {
    expect(S.cityCaseVariants('bangalore')).toEqual(expect.arrayContaining(['bangalore', 'Bangalore', 'BANGALORE']));
    expect(S.cityCaseVariants('  new   delhi ')).toEqual(expect.arrayContaining(['New Delhi', 'new delhi']));
    expect(S.cityCaseVariants('')).toEqual([]);
  });
});
