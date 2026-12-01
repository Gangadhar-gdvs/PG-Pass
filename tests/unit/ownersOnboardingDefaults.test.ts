import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { FREE_MAX_BEDS, FREE_MAX_PHOTOS, FREE_MAX_STAFF } from '@/lib/constants/limits';
import { ACCOUNT_STATUS, PLAN_TIER } from '@/lib/constants/status';

const db = createFakeDb();

vi.mock('@/lib/server/firebase-admin', () => ({
  adminDb: db,
}));

describe('ownersService.upsertProfile onboarding defaults', () => {
  let ownersService: typeof import('@/lib/server/services/owners.service').ownersService;

  beforeAll(async () => {
    ({ ownersService } = await import('@/lib/server/services/owners.service'));
  }, 15_000);

  beforeEach(() => {
    db.reset();
  });

  it('initializes accountStatus, free plan limits, and receipt seq when a login/avatar stub doc already exists', async () => {
    db.seed('owners', 'owner-stub', {
      currentSessionId: 'sid-1',
      avatarKey: 'avatar/owner-stub/photo.webp',
    });

    const saved = await ownersService.upsertProfile('owner-stub', {
      name: 'Ravi Kumar',
      phone: '9876543210',
      pgName: 'Sri Sai PG',
      address: 'HSR Layout, Bengaluru',
      upiId: 'ravi@upi',
    });

    expect(saved.accountStatus).toBe(ACCOUNT_STATUS.ACTIVE);
    expect(saved.plan).toBe(PLAN_TIER.FREE);
    expect(saved.maxBeds).toBe(FREE_MAX_BEDS);
    expect(saved.maxTenants).toBe(FREE_MAX_BEDS);
    expect(saved.maxPhotos).toBe(FREE_MAX_PHOTOS);
    expect(saved.maxStaff).toBe(FREE_MAX_STAFF);
    expect(saved.nextReceiptSeq).toBe(0);
    expect(saved.createdAt).toBeDefined();

    const stored = db.read('owners', 'owner-stub');
    expect(stored?.accountStatus).toBe(ACCOUNT_STATUS.ACTIVE);
    expect(stored?.plan).toBe(PLAN_TIER.FREE);
    expect(stored?.maxBeds).toBe(FREE_MAX_BEDS);
    expect(stored?.nextReceiptSeq).toBe(0);
    expect(stored?.currentSessionId).toBe('sid-1');
    expect(stored?.avatarKey).toBe('avatar/owner-stub/photo.webp');
  });

  it('does not overwrite already-provisioned plan, quota, suspension, or receipt sequence', async () => {
    const existingCreatedAt = { seconds: 1700000000, nanoseconds: 0 };
    db.seed('owners', 'owner-pro', {
      id: 'owner-pro',
      accountStatus: ACCOUNT_STATUS.SUSPENDED,
      plan: PLAN_TIER.PRO,
      maxBeds: 200,
      maxTenants: 200,
      maxPhotos: 500,
      maxStaff: 10,
      nextReceiptSeq: 42,
      createdAt: existingCreatedAt,
    });

    const saved = await ownersService.upsertProfile('owner-pro', {
      name: 'Priya',
      phone: '9876543211',
      pgName: 'Green Residency',
      address: 'Indiranagar',
      upiId: 'priya@okicici',
    });

    expect(saved.accountStatus).toBe(ACCOUNT_STATUS.SUSPENDED);
    expect(saved.plan).toBe(PLAN_TIER.PRO);
    expect(saved.maxBeds).toBe(200);
    expect(saved.maxStaff).toBe(10);
    expect(saved.nextReceiptSeq).toBe(42);
    expect(saved.createdAt).toEqual(existingCreatedAt);
  });
});
