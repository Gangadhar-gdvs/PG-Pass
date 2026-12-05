/**
 * BILLING / SUBSCRIPTION + PLAN QUOTAS.
 *
 * Price is computed server-side (client can't understate it); un-purchasable
 * plans are rejected; and plan limits (maxBeds) are enforced on create.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { adminDb } from '@/lib/server/firebase-admin';
import { PLAN_TIER } from '@/lib/constants/status';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;

seedBeforeAll();

describe('Subscription — server-computed pricing', () => {
  it('one pending request at a time: refused until the admin reviews the seeded one', async () => {
    // Owner A already has a pending request in the fixtures (mock-subreq-a1).
    await expectStatus(
      () =>
        subscriptionsService.submitUpgrade({
          ownerId: A,
          requestedPlan: PLAN_TIER.PRO,
          billingCycle: 'monthly',
          utrReference: 'utrupgrade00',
        }),
      409
    );
    await subscriptionsService.rejectUpgrade('mock-subreq-a1', 'mock-admin-super', 'No payment found for this UTR');
  });

  it('prices a Pro monthly upgrade on the server (₹1,999 = 199900 paise)', async () => {
    const req = await subscriptionsService.submitUpgrade({
      ownerId: A,
      requestedPlan: PLAN_TIER.PRO,
      billingCycle: 'monthly',
      utrReference: 'utrupgrade01',
    });
    expect(req.amountPaise).toBe(199900);
    expect(req.status).toBe('pending');
  });

  it('prices a Growth yearly upgrade (₹9,990 = 999000 paise)', async () => {
    const req = await subscriptionsService.submitUpgrade({
      ownerId: B,
      requestedPlan: PLAN_TIER.GROWTH,
      billingCycle: 'yearly',
      utrReference: 'utrupgrade02',
    });
    expect(req.amountPaise).toBe(999000);
  });

  it('rejects an un-purchasable plan (free) with 400', async () => {
    await expectStatus(
      () =>
        subscriptionsService.submitUpgrade({
          ownerId: A,
          requestedPlan: PLAN_TIER.FREE,
          billingCycle: 'monthly',
          utrReference: 'utrupgrade03',
        }),
      400
    );
  });
});

describe('Plan quotas — beds', () => {
  it('allows a bed within quota', async () => {
    const bed = await bedsService.createBed(A, {
      roomNumber: '301',
      bedLabel: 'A',
      rentAmountPaise: 1100000,
      floor: 3,
    });
    expect(bed.ownerId).toBe(A);
  });

  it('rejects a duplicate bed (same room + label) with 409', async () => {
    await expectStatus(
      () => bedsService.createBed(A, { roomNumber: '301', bedLabel: 'A', rentAmountPaise: 1100000, floor: 3 }),
      409
    );
  });

  it('enforces the maxBeds quota (403 once the limit is hit)', async () => {
    // Pin owner B to a tiny quota; B already has 1 seeded bed → next create 403s.
    await adminDb.collection('owners').doc(B).update({ maxBeds: 1 });
    await expectStatus(
      () => bedsService.createBed(B, { roomNumber: '9', bedLabel: 'Z', rentAmountPaise: 900000, floor: 9 }),
      403
    );
  });
});
