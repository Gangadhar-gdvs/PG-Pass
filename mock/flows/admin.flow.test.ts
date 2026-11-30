/**
 * ADMIN (platform operator) panel — full flow against the local emulator.
 *
 * Covers: platform overview spans ALL owners (admin is cross-owner by design);
 * approving a pending subscription upgrade; suspending then reactivating an
 * owner account (and the owner doc reflecting it); creating a staff admin; and
 * the super-only guard on admin management.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';

import { getPlatformOverview } from '@/lib/server/services/adminOverview.service';
import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { adminAccountsService } from '@/lib/server/services/adminAccounts.service';
import { adminUsersService } from '@/lib/server/services/adminUsers.service';
import { adminDb, adminAuth } from '@/lib/server/firebase-admin';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';

seedBeforeAll();

describe('Admin panel — platform overview (cross-owner by design)', () => {
  it('sees BOTH owners in the platform overview', async () => {
    const overview = await getPlatformOverview(50);
    const ownerIds = overview.allPgs.map((pg) => pg.owner.id);
    expect(ownerIds).toContain(IDS.ownerA.uid);
    expect(ownerIds).toContain(IDS.ownerB.uid);
  });
});

describe('Admin panel — subscription approval', () => {
  it('approves the pending upgrade and upgrades the plan', async () => {
    await subscriptionsService.approveUpgrade('mock-subreq-a1', IDS.admin.uid);
    const req = await adminDb.collection('subscription_requests').doc('mock-subreq-a1').get();
    expect(req.data()?.status).toBe('approved');
    const owner = await adminDb.collection('owners').doc(IDS.ownerA.uid).get();
    expect(owner.data()?.plan).toBe('pro');
  });
});

describe('Admin panel — account suspension', () => {
  it('suspends then reactivates owner B', async () => {
    await adminAccountsService.setAccountStatus({
      targetType: 'owner',
      targetId: IDS.ownerB.uid,
      suspend: true,
      reason: 'Mock compliance hold',
      actorUid: IDS.admin.uid,
    });
    let owner = await adminDb.collection('owners').doc(IDS.ownerB.uid).get();
    expect(owner.data()?.accountStatus).toBe('suspended');
    // Claim should reflect suspension too.
    const claims = (await adminAuth.getUser(IDS.ownerB.uid)).customClaims || {};
    expect(claims.suspended).toBe(true);

    await adminAccountsService.setAccountStatus({
      targetType: 'owner',
      targetId: IDS.ownerB.uid,
      suspend: false,
      reason: 'Hold cleared',
      actorUid: IDS.admin.uid,
    });
    owner = await adminDb.collection('owners').doc(IDS.ownerB.uid).get();
    expect(owner.data()?.accountStatus).toBe('active');
  });
});

describe('Admin panel — admin management (super-only surface)', () => {
  it('creates a staff admin from an existing auth user, then suspends them', async () => {
    // The target must already be an Auth user (admins sign in with their own
    // account); reuse owner B's auth user as a stand-in existing account.
    const created = await adminUsersService.createAdmin(IDS.admin.uid, {
      email: IDS.ownerB.email,
      name: 'Delegated Admin',
      permissions: [ADMIN_PERMISSIONS.PLATFORM_VIEW, ADMIN_PERMISSIONS.SUPPORT_MANAGE],
    });
    expect(created.role).toBe('staff');
    // admins.manage must NEVER be grantable to a staff admin.
    expect(created.permissions).not.toContain(ADMIN_PERMISSIONS.ADMINS_MANAGE);

    const suspended = await adminUsersService.setStatus(IDS.admin.uid, created.id, 'suspended');
    expect(suspended.accountStatus).toBe('suspended');
  });

  it('refuses to let an admin change their own status (400)', async () => {
    await expectStatus(
      () => adminUsersService.setStatus(IDS.admin.uid, IDS.admin.uid, 'suspended'),
      400
    );
  });
});
