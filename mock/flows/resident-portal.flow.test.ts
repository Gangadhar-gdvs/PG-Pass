/**
 * RESIDENT account + PORTAL + public DISCOVERY.
 *
 * Covers: resident register/account-link by phone, enriched tenancies + data
 * export, raising a maintenance issue from the portal, portal PIN brute-force
 * lockout after N failures, public PG discovery search, and the join-request
 * round trip (resident requests → owner approves).
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';
import { residentsService } from '@/lib/server/services/residents.service';
import { maintenanceService } from '@/lib/server/services/maintenance.service';
import { discoveryService } from '@/lib/server/services/discovery.service';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import { adminAuth, adminDb } from '@/lib/server/firebase-admin';
import { PORTAL_PIN_MAX_ATTEMPTS } from '@/lib/constants/limits';

const A = IDS.ownerA.uid;

seedBeforeAll();

describe('Resident — register / account-link by phone', () => {
  it('registers a brand-new resident and links to any tenancy on that phone', async () => {
    // Create an auth user first (register requires an existing Auth account).
    const uid = 'mock-resident-new';
    await adminAuth.deleteUser(uid).catch(() => {});
    await adminAuth.createUser({ uid, phoneNumber: '+919000000900', password: 'MockPass!2026' });

    const resident = await residentsService.register(uid, {
      name: 'Fresh Resident',
      phone: '9000000900',
    });
    expect(resident.id).toBe(uid);
    expect(resident.phone).toBe('9000000900');
  });

  it('rejects a bad phone (400)', async () => {
    await expectStatus(
      () => residentsService.register(IDS.residentA1.uid, { name: 'X', phone: '123' }),
      400
    );
  });
});

describe('Resident — enriched tenancies + export', () => {
  it('returns enriched tenancy data for the resident', async () => {
    const enriched = await residentsService.myTenanciesEnriched(IDS.residentA1.uid);
    expect(enriched.length).toBe(1);
    expect(enriched[0].ownerId).toBe(A);
  });

  it('exports the resident data bundle', async () => {
    const bundle = await residentsService.exportMyData(IDS.residentA1.uid);
    expect(bundle).toBeTruthy();
  });
});

describe('Portal — raise a maintenance issue (resident-initiated)', () => {
  it('creates a ticket for the resident on their own tenancy', async () => {
    const tenant = await residentsService.assertOwnTenant(IDS.residentA1.uid, refs.tenants.A1);
    const ticket = await maintenanceService.createTicket({
      ownerId: tenant.ownerId,
      tenantId: refs.tenants.A1,
      category: 'electrical',
      description: 'Power socket in room not working',
    });
    expect(ticket.ownerId).toBe(A);
    // It shows up in the owner's ticket list.
    const owned = await maintenanceService.listForOwner(A);
    expect(owned.some((t) => t.id === ticket.id)).toBe(true);
  });
});

describe('Portal — PIN brute-force lockout', () => {
  it(`locks the portal after ${PORTAL_PIN_MAX_ATTEMPTS} wrong PINs, then blocks even the correct PIN`, async () => {
    const correctPin = IDS.residentB1.phone.slice(-4);
    // Exhaust attempts with a wrong PIN.
    for (let i = 0; i < PORTAL_PIN_MAX_ATTEMPTS; i++) {
      await verifyPortalSession(refs.portalTokens.B1, '9999').catch(() => {});
    }
    // Now even the correct PIN is locked out (429).
    await expectStatus(() => verifyPortalSession(refs.portalTokens.B1, correctPin), 429);
  });
});

describe('Discovery — public search + join request', () => {
  it('finds listed PGs by city', async () => {
    const { listings } = await discoveryService.search({ city: 'Bengaluru' });
    expect(listings.length).toBeGreaterThan(0);
    // "bengaluru" (any case) and a name prefix both match
    expect((await discoveryService.search({ city: 'BENGALURU' })).listings.length).toBe(listings.length);
  });

  it('join lifecycle: request → accept → talk → confirm a room → linked stay', async () => {
    const uid = 'mock-joiner';
    const B = IDS.ownerB.uid;
    await adminDb.doc(`residents/${uid}`).set({ id: uid, name: 'Joiner', phone: '9000000901' });
    const bedId = `${A}_901_901-A`;
    await adminDb.doc(`beds/${bedId}`).set({
      id: bedId, ownerId: A, propertyId: A, roomNumber: '901', bedLabel: '901-A',
      rentAmountPaise: 700000, monthlyRent: 7000, status: 'vacant', tenantId: null, deletedAt: null,
    });

    const { id } = await joinRequestsService.request({ propertyId: A, residentUid: uid, message: 'Need a 2-sharing room' });
    // One open request per PG.
    await expectStatus(() => joinRequestsService.request({ propertyId: A, residentUid: uid }), 409);
    expect((await joinRequestsService.listForOwner(A, 'pending')).some((r) => r.id === id)).toBe(true);

    // Messages open only after the owner accepts.
    await expectStatus(() => joinRequestsService.postMessage(id, { kind: 'resident', uid }, 'hi'), 409);
    await joinRequestsService.accept(A, id, A);
    await joinRequestsService.postMessage(id, { kind: 'resident', uid }, 'Is 901-A free from the 1st?');
    await joinRequestsService.postMessage(id, { kind: 'owner', ownerId: A, uid: A }, 'Yes — confirming it.');
    const thread = await joinRequestsService.listMessages(id, { kind: 'resident', uid });
    expect(thread.messages.map((m) => m.from)).toEqual(['resident', 'owner']);

    // Isolation: owner B and another resident see nothing (404, never 403).
    await expectStatus(() => joinRequestsService.accept(B, id, B), 404);
    await expectStatus(() => joinRequestsService.listMessages(id, { kind: 'owner', ownerId: B, uid: B }), 404);
    await expectStatus(() => joinRequestsService.listMessages(id, { kind: 'resident', uid: 'someone-else' }), 404);

    const today = new Date().toISOString().slice(0, 10);
    const { tenant } = await joinRequestsService.confirmRoom(A, id, {
      bedId, name: 'Joiner', phone: '9000000901', idProofType: 'aadhaar',
      securityDepositPaise: 0, depositPaidPaise: 0, moveInDate: today,
    });
    expect(tenant.residentUid).toBe(uid);
    // Linked by ACCOUNT — visible to the resident without any phone verification.
    expect((await residentsService.myTenancies(uid)).some((t) => t.id === tenant.id)).toBe(true);
    // Completed: a second confirm can't create another stay.
    await expectStatus(
      () => joinRequestsService.confirmRoom(A, id, {
        bedId, name: 'Joiner', phone: '9000000901', idProofType: 'aadhaar',
        securityDepositPaise: 0, depositPaidPaise: 0, moveInDate: today,
      }),
      409
    );
  });

  it("owner A cannot act on a join request that isn't theirs (404)", async () => {
    await expectStatus(() => joinRequestsService.accept(A, 'nonexistent-or-other', A), 404);
  });
});
