import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Join-request lifecycle: request → accept → chat → confirm room → linked stay,
 * plus every isolation / state-machine guard.
 */

const db = createFakeDb();
const notify = vi.fn(async () => {});

vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({
  recordEvent: vi.fn(async () => {}),
  recordSystemLog: vi.fn(async () => {}),
}));
vi.mock('@/lib/server/services/userNotifications.service', () => ({
  userNotificationsService: { createForUser: notify },
}));
vi.mock('@/lib/server/services/residentEmail.service', () => ({
  residentEmailService: { welcome: vi.fn(async () => {}) },
}));

let J: typeof import('@/lib/server/services/joinRequests.service').joinRequestsService;
let R: typeof import('@/lib/server/services/residents.service').residentsService;

beforeAll(async () => {
  J = (await import('@/lib/server/services/joinRequests.service')).joinRequestsService;
  R = (await import('@/lib/server/services/residents.service')).residentsService;
}, 20_000);

const OWNER = 'ownerA';
const OTHER_OWNER = 'ownerB';
const RES = 'res1';
const owner = { kind: 'owner' as const, ownerId: OWNER, uid: OWNER };
const resident = { kind: 'resident' as const, uid: RES };

const status = (p: Promise<unknown>) =>
  p.then(
    () => 'resolved',
    (e: { statusCode?: number }) => e?.statusCode ?? String(e)
  );

const today = () => new Date().toISOString().slice(0, 10);
const stayInput = (bedId = 'bedV') => ({
  bedId,
  name: 'Asha',
  phone: '9876500001',
  idProofType: 'aadhaar',
  securityDepositPaise: 500000,
  depositPaidPaise: 0,
  moveInDate: today(),
});

beforeEach(() => {
  db.reset();
  notify.mockClear();
  db.seed('residents', RES, { id: RES, name: 'Asha', phone: '9876500001' });
  db.seed('residents', 'res2', { id: 'res2', name: 'Other', phone: '9876500002' });
  db.seed('properties', OWNER, { id: OWNER, ownerId: OWNER, pgName: 'Lotus PG', isListed: true });
  db.seed('owners', OWNER, { name: 'Ravi', phone: '9000000001', maxTenants: 20, rentDueDay: 5 });
  db.seed('beds', 'bedV', {
    id: 'bedV', ownerId: OWNER, propertyId: OWNER, roomNumber: '101', bedLabel: '101-A',
    status: 'vacant', rentAmountPaise: 700000, deletedAt: null,
  });
});

describe('join request lifecycle', () => {
  it('request → accept → chat → confirm room creates a stay LINKED to the resident account', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES, message: 'Need a room' });
    expect(notify).toHaveBeenCalledWith(OWNER, 'owner', expect.objectContaining({ type: 'join_request' }));

    // Chat only after acceptance.
    expect(await status(J.postMessage(id, resident, 'hello?'))).toBe(409);
    await J.accept(OWNER, id, OWNER);

    await J.postMessage(id, resident, 'Is 101-A free?');
    await J.postMessage(id, owner, 'Yes, from today.');
    const ownerView = await J.listForOwner(OWNER, 'open');
    expect(ownerView[0]).toMatchObject({ id, status: 'accepted' });
    const thread = await J.listMessages(id, resident);
    expect(thread.messages.map((m) => [m.from, m.mine])).toEqual([
      ['resident', true],
      ['owner', false],
    ]);

    // Resident sees owner contact only once accepted.
    const mine = await J.listForResident(RES);
    expect(mine[0]).toMatchObject({ status: 'accepted', ownerPhone: '9000000001', pgName: 'Lotus PG' });

    const { tenant } = await J.confirmRoom(OWNER, id, stayInput());
    expect(tenant.residentUid).toBe(RES);
    expect(db.read('beds', 'bedV')).toMatchObject({ status: 'occupied', tenantId: tenant.id });
    expect(db.read('join_requests', id)).toMatchObject({ status: 'completed', tenantId: tenant.id, bedLabel: '101-A' });

    // Account-linked: visible without any phone verification.
    expect((await R.myTenancies(RES)).map((t) => t.id)).toEqual([tenant.id]);
    await expect(R.assertOwnTenant(RES, tenant.id)).resolves.toMatchObject({ id: tenant.id });
    expect(await status(R.assertOwnTenant('res2', tenant.id))).toBe(403);
  });

  it('confirming twice (double-tap/retry) never creates a second stay', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.accept(OWNER, id, OWNER);
    await J.confirmRoom(OWNER, id, stayInput());
    db.seed('beds', 'bedW', { id: 'bedW', ownerId: OWNER, roomNumber: '102', bedLabel: '102-A', status: 'vacant', rentAmountPaise: 1, deletedAt: null });
    expect(await status(J.confirmRoom(OWNER, id, stayInput('bedW')))).toBe(409);
    expect(db.all('tenants')).toHaveLength(1);
  });

  it('a room cannot be confirmed before the request is accepted', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    expect(await status(J.confirmRoom(OWNER, id, stayInput()))).toBe(409);
    expect(db.read('beds', 'bedV')?.status).toBe('vacant');
  });
});

describe('isolation — other owners and residents see nothing', () => {
  it('another owner cannot list, accept, read or confirm (404, never a hint)', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    expect(await J.listForOwner(OTHER_OWNER, 'all')).toEqual([]);
    expect(await status(J.accept(OTHER_OWNER, id, OTHER_OWNER))).toBe(404);
    expect(await status(J.listMessages(id, { kind: 'owner', ownerId: OTHER_OWNER, uid: OTHER_OWNER }))).toBe(404);
    await J.accept(OWNER, id, OWNER);
    expect(await status(J.postMessage(id, { kind: 'owner', ownerId: OTHER_OWNER, uid: OTHER_OWNER }, 'hi'))).toBe(404);
    expect(await status(J.confirmRoom(OTHER_OWNER, id, stayInput()))).toBe(404);
  });

  it('another resident cannot read, post to or cancel the request', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.accept(OWNER, id, OWNER);
    const intruder = { kind: 'resident' as const, uid: 'res2' };
    expect(await status(J.listMessages(id, intruder))).toBe(404);
    expect(await status(J.postMessage(id, intruder, 'hi'))).toBe(404);
    expect(await status(J.cancel('res2', id))).toBe(404);
    expect(await J.listForResident('res2')).toEqual([]);
  });
});

describe('state machine', () => {
  it('one open request per PG; a closed one keeps its history and a new request gets a new thread', async () => {
    const first = await J.request({ propertyId: OWNER, residentUid: RES });
    expect(await status(J.request({ propertyId: OWNER, residentUid: RES }))).toBe(409);
    await J.accept(OWNER, first.id, OWNER);
    await J.postMessage(first.id, resident, 'old thread');
    await J.cancel(RES, first.id);
    expect(db.read('join_requests', first.id)?.status).toBe('cancelled');

    const second = await J.request({ propertyId: OWNER, residentUid: RES });
    expect(second.id).not.toBe(first.id);
    // Old thread untouched (no data loss), new one starts empty.
    expect((await J.listMessages(first.id, resident)).messages).toHaveLength(1);
    expect((await J.listMessages(second.id, resident)).messages).toHaveLength(0);
  });

  it('closed requests reject further actions', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.decline(OWNER, id, OWNER, 'Full this month');
    expect(await status(J.accept(OWNER, id, OWNER))).toBe(409);
    expect(await status(J.postMessage(id, owner, 'hi'))).toBe(409);
    expect(await status(J.cancel(RES, id))).toBe(409);
    expect((await J.listForResident(RES))[0]).toMatchObject({ status: 'declined', declineReason: 'Full this month', ownerPhone: null });
  });

  it('unlisted PGs cannot be requested', async () => {
    db.seed('properties', 'hidden', { id: 'hidden', ownerId: OTHER_OWNER, pgName: 'Hidden', isListed: false });
    expect(await status(J.request({ propertyId: 'hidden', residentUid: RES }))).toBe(404);
  });

  it('unread counters: a message bumps the other side; reading clears your own', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.accept(OWNER, id, OWNER);
    await J.postMessage(id, resident, 'one');
    await J.postMessage(id, resident, 'two');
    expect((await J.listForOwner(OWNER, 'open'))[0].unread).toBe(2);
    await J.listMessages(id, owner);
    expect((await J.listForOwner(OWNER, 'open'))[0].unread).toBe(0);
  });
});

describe('DPDP data export covers join requests, chat, reviews, ratings and notifications', () => {
  it('includes only the caller’s own records', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES, message: 'Need a room' });
    await J.accept(OWNER, id, OWNER);
    await J.postMessage(id, resident, 'Is 101-A free?');
    await J.postMessage(id, owner, 'Yes.');
    // Someone else's request must never appear.
    await J.request({ propertyId: OWNER, residentUid: 'res2', message: 'Other person' });
    db.seed('pg_reviews', `${OWNER}_${RES}`, { propertyId: OWNER, reviewerUid: RES, rating: 5, text: 'Great', hidden: false });
    db.seed('pg_reviews', `${OWNER}_res2`, { propertyId: OWNER, reviewerUid: 'res2', rating: 1, text: 'Not mine' });
    db.seed('staff_ratings', `s1_${RES}`, { staffUid: 's1', reviewerUid: RES, rating: 4, note: 'Helpful' });
    db.seed('notifications', 'n1', { recipientUid: RES, title: 'Request accepted', body: 'Chat now', read: false });
    db.seed('notifications', 'n2', { recipientUid: 'res2', title: 'Not mine', body: 'x', read: false });

    const out = (await R.exportMyData(RES)) as {
      joinRequests: Array<{ message: string; status: string; messages: Array<{ from: string; text: string }> }>;
      reviews: Array<{ text: string }>;
      staffRatings: Array<{ note: string }>;
      notifications: Array<{ title: string }>;
    };
    expect(out.joinRequests).toHaveLength(1);
    expect(out.joinRequests[0]).toMatchObject({ message: 'Need a room', status: 'accepted' });
    expect(out.joinRequests[0].messages.map((m) => [m.from, m.text])).toEqual([
      ['resident', 'Is 101-A free?'],
      ['owner', 'Yes.'],
    ]);
    expect(out.reviews.map((r) => r.text)).toEqual(['Great']);
    expect(out.staffRatings.map((r) => r.note)).toEqual(['Helpful']);
    expect(out.notifications.map((n) => n.title)).toEqual(['Request accepted']);
    expect(JSON.stringify(out)).not.toContain('Not mine');
    expect(JSON.stringify(out)).not.toContain('Other person');
  });
});

describe('the agreed rent is stored on the stay', () => {
  it('confirming a room with a negotiated rent keeps it for every later bill', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.accept(OWNER, id, OWNER);
    const { tenant } = await J.confirmRoom(OWNER, id, { ...stayInput(), initialRentAmountPaise: 650000 });
    expect(db.read('tenants', tenant.id)).toMatchObject({ rentAmountPaise: 650000, monthlyRent: 6500 });
  });
  it('without a negotiated rent the bed price is stored', async () => {
    const { id } = await J.request({ propertyId: OWNER, residentUid: RES });
    await J.accept(OWNER, id, OWNER);
    const { tenant } = await J.confirmRoom(OWNER, id, stayInput());
    expect(db.read('tenants', tenant.id)).toMatchObject({ rentAmountPaise: 700000 });
  });
});
