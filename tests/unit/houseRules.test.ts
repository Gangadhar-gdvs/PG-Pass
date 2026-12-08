import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { cleanRules, DEFAULT_SELECTED, formatTime12, needsAcceptance, ruleLines } from '@/lib/houseRules';

/** PG house rules & terms, accepted before joining (8 Dec 2026). */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: vi.fn(async () => {}), recordSystemLog: vi.fn(async () => {}) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: vi.fn(async () => {}) } }));
vi.mock('@/lib/server/services/residentEmail.service', () => ({ residentEmailService: { welcome: vi.fn(async () => {}) } }));

let H: typeof import('@/lib/server/services/houseRules.service').houseRulesService;
let J: typeof import('@/lib/server/services/joinRequests.service').joinRequestsService;
beforeAll(async () => {
  H = (await import('@/lib/server/services/houseRules.service')).houseRulesService;
  J = (await import('@/lib/server/services/joinRequests.service')).joinRequestsService;
}, 20_000);

const OWNER = 'ownerA';
const status = (p: Promise<unknown>) => p.then(() => 'resolved', (e: { statusCode?: number; code?: string }) => e?.code ?? e?.statusCode ?? String(e));

beforeEach(() => {
  db.reset();
  db.seed('residents', 'res1', { id: 'res1', name: 'Asha', phone: '9876500001' });
  db.seed('properties', OWNER, { id: OWNER, ownerId: OWNER, pgName: 'Lotus PG', isListed: true });
  db.seed('properties', 'px', { id: 'px', ownerId: 'ownerB', pgName: 'Other', isListed: true });
  db.seed('owners', OWNER, { name: 'Ravi', phone: '9000000001', maxTenants: 20, rentDueDay: 5, noticePeriodDays: 30 });
  db.seed('beds', 'bedV', { id: 'bedV', ownerId: OWNER, propertyId: OWNER, roomNumber: '101', bedLabel: '101-A', status: 'vacant', rentAmountPaise: 700000, deletedAt: null });
});

describe('rules model', () => {
  it('keeps only known rules, trims custom ones, validates times', () => {
    const r = cleanRules({ selected: ['no-smoking', 'made-up', 'no-smoking'], custom: ['  Laundry  7–9  ', '', 42], timings: { gateClose: '22:30', quietFrom: '25:00' } });
    expect(r).toEqual({ selected: ['no-smoking'], custom: ['Laundry 7–9'], timings: { gateClose: '22:30' } });
    expect(DEFAULT_SELECTED.length).toBeGreaterThan(10);
  });
  it('reads as plain lines: timings first, notice period filled in, custom last', () => {
    const lines = ruleLines({ selected: ['notice-period', 'no-smoking'], custom: ['No loud music'], timings: { gateClose: '22:30', visitorsFrom: '10:00', visitorsTo: '20:00' } }, { noticePeriodDays: 30 });
    expect(lines).toEqual([
      'The main gate closes at 10:30 pm.',
      'Visitor hours: 10:00 am – 8:00 pm.',
      'Smoking is not allowed inside the PG.',
      'Give 30 days’ notice before moving out; otherwise it may be adjusted from the deposit.',
      'No loud music',
    ]);
    expect(formatTime12('00:05')).toBe('12:05 am');
    expect(formatTime12('12:00')).toBe('12:00 pm');
  });
  it('acceptance is needed for a newer version only', () => {
    expect(needsAcceptance(0, null)).toBe(false);
    expect(needsAcceptance(2, null)).toBe(true);
    expect(needsAcceptance(2, { version: 1 })).toBe(true);
    expect(needsAcceptance(2, { version: 2 })).toBe(false);
  });
});

describe('houseRulesService', () => {
  it('shows defaults until saved; each save is a new version and keeps the previous one', async () => {
    expect(await H.get(OWNER, OWNER)).toMatchObject({ version: 0, selected: DEFAULT_SELECTED });
    expect(await H.publicFor(OWNER, OWNER)).toBeNull();
    await H.save(OWNER, OWNER, { selected: ['no-smoking'], custom: [], timings: {} }, OWNER);
    const v2 = await H.save(OWNER, OWNER, { selected: ['no-smoking', 'no-pets'], custom: ['No loud music'], timings: { gateClose: '23:00' } }, OWNER);
    expect(v2.version).toBe(2);
    expect((db.read('house_rules', OWNER)?.previous as { version: number }).version).toBe(1);
    expect((await H.publicFor(OWNER, OWNER))?.lines[0]).toBe('The main gate closes at 11:00 pm.');
    expect(await status(H.save(OWNER, 'px', { selected: [] }, OWNER))).toBe(403); // not their PG
    expect(await status(H.save(OWNER, OWNER, { selected: [], custom: [], timings: {} }, OWNER))).toBe(400); // empty
  });

  it('a join request needs the CURRENT rules accepted; the stay inherits the acceptance', async () => {
    await H.save(OWNER, OWNER, { selected: ['no-smoking'] }, OWNER);
    expect(await status(J.request({ propertyId: OWNER, residentUid: 'res1' }))).toBe('RULES_NOT_ACCEPTED');
    await H.save(OWNER, OWNER, { selected: ['no-smoking', 'no-pets'] }, OWNER); // now v2
    expect(await status(J.request({ propertyId: OWNER, residentUid: 'res1', acceptedRulesVersion: 1 }))).toBe('RULES_NOT_ACCEPTED');

    const { id } = await J.request({ propertyId: OWNER, residentUid: 'res1', acceptedRulesVersion: 2 });
    expect(db.read('join_requests', id)).toMatchObject({ rulesAcceptedVersion: 2 });
    await J.accept(OWNER, id, OWNER);
    const { tenant } = await J.confirmRoom(OWNER, id, {
      bedId: 'bedV', name: 'Asha', phone: '9876500001', idProofType: 'aadhaar', securityDepositPaise: 0, depositPaidPaise: 0, moveInDate: new Date().toISOString().slice(0, 10),
    });
    const stay = db.read('tenants', tenant.id)!;
    expect(stay.rulesAcceptance).toMatchObject({ version: 2, via: 'join_request' });
    expect((await H.forStay({ ownerId: OWNER, propertyId: OWNER, rulesAcceptance: stay.rulesAcceptance as never }))?.needsAcceptance).toBe(false);

    // Owner changes the rules → the resident must accept v3; an outdated accept is refused.
    await H.save(OWNER, OWNER, { selected: ['no-smoking'], custom: ['No loud music'] }, OWNER);
    const view = await H.forStay(db.read('tenants', tenant.id) as never);
    expect(view).toMatchObject({ version: 3, needsAcceptance: true });
    expect(await status(H.acceptForStay(tenant.id, 2, 'resident_app'))).toBe('RULES_CHANGED');
    await H.acceptForStay(tenant.id, 3, 'pass');
    const after = db.read('tenants', tenant.id)!;
    expect(after.rulesAcceptance).toMatchObject({ version: 3, via: 'pass' });
    expect(after.rulesAcceptanceHistory).toHaveLength(2);
  });

  it('a PG without rules needs no acceptance to join', async () => {
    expect(await status(J.request({ propertyId: OWNER, residentUid: 'res1' }))).toBe('resolved');
  });
});
