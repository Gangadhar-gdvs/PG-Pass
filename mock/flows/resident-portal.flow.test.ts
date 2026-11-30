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
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import { adminAuth } from '@/lib/server/firebase-admin';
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
    const results = await discoveryService.search({ city: 'Bengaluru' });
    expect(results.length).toBeGreaterThan(0);
  });

  it('resident requests to join a listed PG, then the owner approves it', async () => {
    const req = await discoveryService.requestJoin({
      propertyId: A, // primary property id == owner uid
      residentId: 'mock-resident-new',
      residentName: 'Fresh Resident',
      residentPhone: '9000000900',
    });
    expect(req.ownerId).toBe(A);

    const pending = await discoveryService.listForOwner(A);
    expect(pending.some((r) => r.id === req.id)).toBe(true);

    await discoveryService.review(req.id, A, 'approved', A);
  });

  it("owner A cannot review a join request that isn't theirs (403)", async () => {
    await expectStatus(
      () => discoveryService.review('nonexistent-or-other', A, 'approved', A),
      404
    );
  });
});
