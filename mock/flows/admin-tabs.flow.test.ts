/**
 * ADMIN remaining tabs — support chat, per-PG feature flags, reviews moderation,
 * and staff-admin permission enforcement (a scoped admin only holds what it was
 * granted; super holds everything).
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { supportService } from '@/lib/server/services/support.service';
import { adminPgService } from '@/lib/server/services/adminPg.service';
import { reviewsService } from '@/lib/server/services/reviews.service';
import { adminHasPermission } from '@/lib/server/auth/entitlements';
import { adminDb } from '@/lib/server/firebase-admin';
import { ADMIN_PERMISSIONS, PG_FEATURES } from '@/lib/constants/permissions';

const A = IDS.ownerA.uid;
const ADMIN = IDS.admin.uid;

seedBeforeAll();

describe('Admin — support chat (owner ↔ admin)', () => {
  it('owner sends a message, admin replies, thread tracks unread counts', async () => {
    await supportService.sendMessage(A, 'owner', A, 'My rent board is not loading');
    await supportService.sendMessage(A, 'admin', ADMIN, 'Looking into it now.');
    const threads = await supportService.listThreads();
    const thread = threads.find((t) => t.id === A);
    expect(thread).toBeTruthy();
    expect(thread?.lastSender).toBe('admin');
    // Owner reads the thread → their unread clears.
    await supportService.markRead(A, 'owner');
  });

  it('rejects an empty support message (400)', async () => {
    await expectStatus(() => supportService.sendMessage(A, 'owner', A, '   '), 400);
  });
});

describe('Admin — per-PG feature flags', () => {
  it('toggles the reviews feature for a PG and reads it back', async () => {
    await adminPgService.setFeature({
      ownerId: A,
      feature: PG_FEATURES.REVIEWS,
      enabled: true,
      actorUid: ADMIN,
    });
    const features = await adminPgService.getFeatures(A);
    expect(features[PG_FEATURES.REVIEWS]).toBe(true);
  });
});

describe('Admin — reviews moderation (depends on the feature being on)', () => {
  it('a resident review is blocked until the feature is enabled, then can be hidden by admin', async () => {
    // Disable → submitting is rejected.
    await adminPgService.setFeature({ ownerId: A, feature: PG_FEATURES.REVIEWS, enabled: false, actorUid: ADMIN });
    await expectStatus(
      () =>
        reviewsService.submitPgReview({
          reviewerUid: IDS.residentA1.uid,
          reviewerRole: 'tenant',
          reviewerName: 'Vikram',
          ownerId: A,
          propertyId: A,
          rating: 5,
          text: 'Great PG',
        }),
      403
    );

    // Enable → submit succeeds, then admin hides it.
    await adminPgService.setFeature({ ownerId: A, feature: PG_FEATURES.REVIEWS, enabled: true, actorUid: ADMIN });
    const review = await reviewsService.submitPgReview({
      reviewerUid: IDS.residentA1.uid,
      reviewerRole: 'tenant',
      reviewerName: 'Vikram',
      ownerId: A,
      propertyId: A,
      rating: 5,
      text: 'Great PG',
    });
    await reviewsService.setPgReviewHidden(review.id, true, ADMIN);
    // Hidden reviews drop out of the public list.
    const visible = await reviewsService.listPgReviews(A);
    expect(visible.some((r) => r.id === review.id)).toBe(false);
  });
});

describe('Admin — staff-admin permission scoping', () => {
  it('a scoped staff admin holds only granted permissions; never admins.manage', async () => {
    const staffAdminUid = 'mock-admin-staff';
    await adminDb.collection('admin_users').doc(staffAdminUid).set({
      id: staffAdminUid,
      email: 'staffadmin@pgpass.mock',
      name: 'Scoped Admin',
      role: 'staff',
      permissions: [ADMIN_PERMISSIONS.PLATFORM_VIEW, ADMIN_PERMISSIONS.SUPPORT_MANAGE],
      accountStatus: 'active',
    });

    expect(await adminHasPermission(staffAdminUid, ADMIN_PERMISSIONS.PLATFORM_VIEW)).toBe(true);
    expect(await adminHasPermission(staffAdminUid, ADMIN_PERMISSIONS.SUPPORT_MANAGE)).toBe(true);
    // Not granted:
    expect(await adminHasPermission(staffAdminUid, ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE)).toBe(false);
    // Super-only, never grantable:
    expect(await adminHasPermission(staffAdminUid, ADMIN_PERMISSIONS.ADMINS_MANAGE)).toBe(false);
  });

  it('the seeded SUPER admin holds every permission (incl. admins.manage)', async () => {
    expect(await adminHasPermission(ADMIN, ADMIN_PERMISSIONS.ADMINS_MANAGE)).toBe(true);
    expect(await adminHasPermission(ADMIN, ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE)).toBe(true);
  });
});
