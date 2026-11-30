/**
 * RESIDENT panel + PORTAL — full flow against the local emulator.
 *
 * Covers: a resident sees ONLY their own tenancies; the portal token+PIN gate
 * works and rejects a wrong PIN; a verified resident can submit a UPI payment
 * claim (pending → verify) with UTR dedup; and a resident cannot reach another
 * owner's/resident's data.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';

import { residentsService } from '@/lib/server/services/residents.service';
import { rentService } from '@/lib/server/services/rent.service';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';

seedBeforeAll();

describe('Resident panel — my tenancies scoping', () => {
  it('resident A1 sees only their own tenancy', async () => {
    const tenancies = await residentsService.myTenancies(IDS.residentA1.uid);
    expect(tenancies.length).toBe(1);
    expect(tenancies[0].id).toBe(refs.tenants.A1);
    expect(tenancies[0].ownerId).toBe(IDS.ownerA.uid);
  });

  it('resident B1 sees only their own tenancy (different owner)', async () => {
    const tenancies = await residentsService.myTenancies(IDS.residentB1.uid);
    expect(tenancies.length).toBe(1);
    expect(tenancies[0].id).toBe(refs.tenants.B1);
    expect(tenancies[0].ownerId).toBe(IDS.ownerB.uid);
  });

  it('assertOwnTenant lets a resident open their own tenancy but not another', async () => {
    const own = await residentsService.assertOwnTenant(IDS.residentA1.uid, refs.tenants.A1);
    expect(own.id).toBe(refs.tenants.A1);
    // A1 must NOT be able to assert ownership of B1's tenancy.
    await expectStatus(() => residentsService.assertOwnTenant(IDS.residentA1.uid, refs.tenants.B1), 403);
  });
});

describe('Portal — token + PIN gate', () => {
  const PIN_A1 = IDS.residentA1.phone.slice(-4);

  it('verifies with the correct token + PIN', async () => {
    const session = await verifyPortalSession(refs.portalTokens.A1, PIN_A1);
    expect(session.tenantId).toBe(refs.tenants.A1);
    expect(session.ownerId).toBe(IDS.ownerA.uid);
  });

  it('rejects a wrong PIN (401)', async () => {
    await expectStatus(() => verifyPortalSession(refs.portalTokens.A1, '0000'), 401);
  });

  it('rejects an unknown token (404)', async () => {
    await expectStatus(() => verifyPortalSession('not-a-real-token', PIN_A1), 404);
  });
});

describe('Portal — resident payment claim (pending → verify)', () => {
  it('submits a UPI claim on the overdue record and flips it to verify', async () => {
    await rentService.claimPayment({
      rentRecordId: refs.rent.A3_overdue,
      ownerId: IDS.ownerA.uid,
      tenantId: refs.tenants.A3,
      normalizedUtr: 'UTRCLAIM12345',
    });
    const rec = await rentService.getRentRecord(refs.rent.A3_overdue, IDS.ownerA.uid);
    expect(rec.status).toBe('verify');
    expect(rec.paymentReference).toBe('UTRCLAIM12345');
  });

  it('rejects a duplicate UTR (409)', async () => {
    await expectStatus(
      () =>
        rentService.claimPayment({
          rentRecordId: refs.rent.A3_overdue,
          ownerId: IDS.ownerA.uid,
          tenantId: refs.tenants.A3,
          normalizedUtr: 'UTRCLAIM12345',
        }),
      409
    );
  });

  it('rejects a claim where the record does not belong to the portal owner/tenant (403)', async () => {
    // Owner B's record, claimed with owner A's portal session → must 403
    // (this is the defense-in-depth ownerId check added to claimPayment).
    await expectStatus(
      () =>
        rentService.claimPayment({
          rentRecordId: refs.rent.B1_current,
          ownerId: IDS.ownerA.uid,
          tenantId: refs.tenants.A3,
          normalizedUtr: 'UTRCROSS99999',
        }),
      403
    );
  });
});
