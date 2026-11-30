/**
 * NOTIFICATIONS · NOTICES · REVIEWS — the communication + feedback surfaces.
 *
 * Covers: in-app notifications create/list/unread/markRead/markAllRead with
 * strict recipient scoping; notice fan-out + viewer audience/room scoping +
 * markRead + soft-delete; staff ratings (feature-gated); and that one user can
 * never read or mark another user's notifications.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll } from './_harness';
import { IDS } from '../data/ids';
import { userNotificationsService } from '@/lib/server/services/userNotifications.service';
import { noticesService } from '@/lib/server/services/notices.service';
import { reviewsService } from '@/lib/server/services/reviews.service';
import { adminPgService } from '@/lib/server/services/adminPg.service';
import { PG_FEATURES } from '@/lib/constants/permissions';

const A = IDS.ownerA.uid;
const R1 = IDS.residentA1.uid;
const R2 = IDS.residentA2.uid;

seedBeforeAll();

describe('In-app notifications — create / unread / read / scoping', () => {
  it('creates notifications and counts unread per recipient', async () => {
    await userNotificationsService.createForUser(R1, 'resident', {
      type: 'rent_paid',
      title: 'Payment received',
      body: 'Your rent for this month is marked paid.',
    });
    await userNotificationsService.createForUser(R1, 'resident', {
      type: 'notice',
      title: 'New notice',
      body: 'Water tank cleaning Sunday.',
    });
    // The seed already gave owner A one unread notification.
    const r1Unread = await userNotificationsService.unreadCount(R1);
    expect(r1Unread).toBeGreaterThanOrEqual(2);
  });

  it('marks one as read and the unread count drops', async () => {
    const list = await userNotificationsService.listForUser(R1, { limit: 10 });
    const before = await userNotificationsService.unreadCount(R1);
    await userNotificationsService.markRead(R1, list[0].id);
    const after = await userNotificationsService.unreadCount(R1);
    expect(after).toBe(before - 1);
  });

  it('markAllRead clears the unread count', async () => {
    await userNotificationsService.markAllRead(R1);
    expect(await userNotificationsService.unreadCount(R1)).toBe(0);
  });

  it('a user cannot mark ANOTHER user\'s notification read (recipient scoping)', async () => {
    await userNotificationsService.createForUser(R2, 'resident', {
      type: 'custom',
      title: 'For R2 only',
      body: 'Private to resident 2.',
    });
    const r2List = await userNotificationsService.listForUser(R2, { limit: 10 });
    const r2NotifId = r2List[0].id;
    // R1 tries to mark R2's notification read → must be a no-op (ownership check),
    // so R2's unread count is unchanged.
    const r2Before = await userNotificationsService.unreadCount(R2);
    await userNotificationsService.markRead(R1, r2NotifId).catch(() => {});
    const r2After = await userNotificationsService.unreadCount(R2);
    expect(r2After).toBe(r2Before);
    // And R1 never sees R2's notification in their own list.
    const r1List = await userNotificationsService.listForUser(R1, { limit: 50 });
    expect(r1List.some((n) => n.id === r2NotifId)).toBe(false);
  });
});

describe('Notices — create / viewer scoping / markRead / soft-delete', () => {
  it('a resident sees an all-audience notice for their PG', async () => {
    const notice = await noticesService.create({
      ownerId: A,
      title: 'Festival dinner',
      body: 'Special dinner on Saturday.',
      audience: 'all',
      createdBy: A,
    });
    const forResident = await noticesService.listForViewer(A, 'residents');
    expect(forResident.some((n) => n.id === notice.id)).toBe(true);

    // Resident marks it read (no throw), then owner soft-deletes it.
    await noticesService.markRead(notice.id, A, R1);
    await noticesService.softDelete(notice.id, A);
    const after = await noticesService.listForViewer(A, 'residents');
    expect(after.some((n) => n.id === notice.id)).toBe(false);
  });

  it('a staff-only notice is NOT shown to the residents audience', async () => {
    const staffNotice = await noticesService.create({
      ownerId: A,
      title: 'Staff rota',
      body: 'Shift change next week.',
      audience: 'staff',
      createdBy: A,
    });
    const forResidents = await noticesService.listForViewer(A, 'residents');
    expect(forResidents.some((n) => n.id === staffNotice.id)).toBe(false);
    const forStaff = await noticesService.listForViewer(A, 'staff');
    expect(forStaff.some((n) => n.id === staffNotice.id)).toBe(true);
  });
});

describe('Reviews — staff rating (feature-gated)', () => {
  it('submits a staff rating once the reviews feature is enabled', async () => {
    await adminPgService.setFeature({
      ownerId: A,
      feature: PG_FEATURES.REVIEWS,
      enabled: true,
      actorUid: IDS.admin.uid,
    });
    const rating = await reviewsService.submitStaffRating({
      reviewerUid: R1,
      reviewerName: 'Vikram',
      staffUid: IDS.staffA.uid,
      rating: 4,
      note: 'Helpful warden',
    });
    expect(rating).toBeTruthy();
    const ratings = await reviewsService.listStaffRatings(IDS.staffA.uid);
    expect(ratings.length).toBeGreaterThanOrEqual(1);
  });
});
