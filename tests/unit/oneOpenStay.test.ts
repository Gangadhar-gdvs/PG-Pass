import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * One CURRENT stay per resident account (8 Dec 2026): past stays are fine, but
 * a second stay without a move-out date — in any PG — is refused, both when a
 * PG confirms a join request and when the resident links a pass.
 */
const db = createFakeDb();
const verifyPortalSession = vi.fn();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: vi.fn(async () => {}), recordSystemLog: vi.fn(async () => {}) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: vi.fn(async () => {}) } }));
vi.mock('@/lib/server/services/residentEmail.service', () => ({ residentEmailService: { welcome: vi.fn(async () => {}) } }));
vi.mock('@/lib/server/security/portalAuth', () => ({ verifyPortalSession }));

let J: typeof import('@/lib/server/services/joinRequests.service').joinRequestsService;
let R: typeof import('@/lib/server/services/residents.service').residentsService;
beforeAll(async () => {
  J = (await import('@/lib/server/services/joinRequests.service')).joinRequestsService;
  R = (await import('@/lib/server/services/residents.service')).residentsService;
}, 20_000);

const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string; statusCode?: number }) => e.code ?? e.statusCode);
const stayInput = { bedId: 'bedB', name: 'Asha', phone: '9876500001', idProofType: 'aadhaar', securityDepositPaise: 0, depositPaidPaise: 0, moveInDate: new Date().toISOString().slice(0, 10) };

beforeEach(() => {
  db.reset();
  db.seed('residents', 'res1', { id: 'res1', name: 'Asha', phone: '9876500001' });
  db.seed('properties', 'ownerB', { id: 'ownerB', ownerId: 'ownerB', pgName: 'Lotus PG', isListed: true });
  db.seed('owners', 'ownerB', { name: 'Ravi', maxTenants: 20, rentDueDay: 5 });
  db.seed('beds', 'bedB', { id: 'bedB', ownerId: 'ownerB', propertyId: 'ownerB', roomNumber: '201', bedLabel: '201-A', status: 'vacant', rentAmountPaise: 700000, deletedAt: null });
  // Asha currently lives at owner A's PG.
  db.seed('tenants', 'stayA', { ownerId: 'ownerA', ownerName: 'Meena', residentUid: 'res1', roomNumber: '104', deletedAt: null });
});

describe('one current stay per resident', () => {
  it('a new PG cannot confirm a room while the old stay has no move-out date', async () => {
    const { id } = await J.request({ propertyId: 'ownerB', residentUid: 'res1' }); // looking around is allowed
    await J.accept('ownerB', id, 'ownerB');
    expect(await code(J.confirmRoom('ownerB', id, stayInput))).toBe('OPEN_STAY_EXISTS');
    expect(db.read('beds', 'bedB')?.status).toBe('vacant'); // nothing changed

    // Old PG records the (future) move-out date → the new PG can confirm.
    db.seed('tenants', 'stayA', { ...db.read('tenants', 'stayA')!, moveOutDate: '2099-01-31' });
    expect(await code(J.confirmRoom('ownerB', id, stayInput))).toBe('ok');
  });

  it('linking a second current stay by pass is refused; a past stay links fine', async () => {
    db.seed('tenants', 'stayB', { ownerId: 'ownerB', name: 'Asha', deletedAt: null });
    verifyPortalSession.mockResolvedValue({ tenantId: 'stayB', ownerId: 'ownerB' });
    expect(await code(R.linkWithPass('res1', 'tok', '0001'))).toBe('OPEN_STAY_EXISTS');

    db.seed('tenants', 'stayOld', { ownerId: 'ownerB', name: 'Asha', deletedAt: null, moveOutDate: '2025-03-31' });
    verifyPortalSession.mockResolvedValue({ tenantId: 'stayOld', ownerId: 'ownerB' });
    expect(await code(R.linkWithPass('res1', 'tok', '0001'))).toBe('ok');
  });
});

describe('restore keeps the one-current-stay rule', () => {
  it('a removed stay cannot be restored while the account lives in another PG', async () => {
    const { tenantsService } = await import('@/lib/server/services/tenants.service');
    db.seed('beds', 'bedA', { id: 'bedA', ownerId: 'ownerA', propertyId: 'ownerA', roomNumber: '104', bedLabel: '104-A', status: 'vacant', rentAmountPaise: 1, deletedAt: null });
    db.seed('tenants', 'removed', { ownerId: 'ownerA', residentUid: 'res1', bedId: 'bedA', name: 'Asha', deletedAt: new Date() });
    const restore = tenantsService.restoreTenant('removed', 'ownerA');
    expect(await restore.then(() => 'ok', (e: { code?: string }) => e.code)).toBe('OPEN_STAY_EXISTS'); // stayA is current
  });
});
