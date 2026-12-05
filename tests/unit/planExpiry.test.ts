import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Plan expiry (decision 5 Dec 2026): reminders 7 days and 1 day before, a
 * reminder + 7 days' grace when it ends, then Free limits — nothing deleted.
 * Each reminder once per end date.
 */
const db = createFakeDb();
const notify = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: notify } }));
vi.mock('@/lib/server/services/email.service', () => ({ emailService: {}, subscriptionApprovedEmail: () => ({}) }));
vi.mock('@/lib/server/services/push.service', () => ({ pushService: { sendToUser: vi.fn() } }));

const { subscriptionsService: S } = await import('@/lib/server/services/subscriptions.service');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 5, 6, 30);
const owner = (id: string, plan: string, endsInDays: number | null, extra: Record<string, unknown> = {}) =>
  db.seed('owners', id, {
    plan,
    maxBeds: plan === 'pro' ? 500 : 100,
    maxPhotos: 500,
    maxStaff: 1,
    ...(endsInDays === null ? {} : { subscriptionExpiresAt: Timestamp.fromMillis(NOW + endsInDays * DAY) }),
    ...extra,
  });
const titles = () => notify.mock.calls.map((c) => `${c[0]}: ${(c[2] as { title: string }).title}`);

beforeEach(() => {
  db.reset();
  notify.mockClear();
});

describe('runExpiryJob', () => {
  it('sends the 7-day and 1-day reminders once each', async () => {
    owner('in6days', 'growth', 6);
    owner('in12h', 'pro', 0.5);
    owner('in30days', 'growth', 30);
    owner('free', 'free', null);
    owner('noEnd', 'growth', null);
    expect(await S.runExpiryJob(NOW)).toEqual({ reminded: 2, downgraded: 0 });
    expect(titles()).toHaveLength(2);
    expect(titles()).toContain('in12h: Your Pro plan ends tomorrow');
    expect(titles().some((t) => /^in6days: Your Growth plan ends on \d{2}\/\d{2}\/2026$/.test(t))).toBe(true);
    notify.mockClear();
    expect(await S.runExpiryJob(NOW + 60_000)).toEqual({ reminded: 0, downgraded: 0 }); // never repeated
  });

  it('when it ends: a grace reminder, limits unchanged', async () => {
    owner('ended', 'growth', -2);
    await S.runExpiryJob(NOW);
    expect(titles()).toEqual(['ended: Your Growth plan has ended']);
    expect(db.read('owners', 'ended')).toMatchObject({ plan: 'growth', maxBeds: 100 });
  });

  it('after 7 days of grace the account moves to Free limits (nothing deleted)', async () => {
    owner('gone', 'pro', -8);
    db.seed('beds', 'b1', { ownerId: 'gone', deletedAt: null });
    expect(await S.runExpiryJob(NOW)).toEqual({ reminded: 0, downgraded: 1 });
    expect(db.read('owners', 'gone')).toMatchObject({ plan: 'free', maxBeds: 20, maxPhotos: 40, maxStaff: 0, previousPlan: 'pro' });
    expect(db.read('beds', 'b1')).toBeTruthy();
    expect(titles()).toEqual(['gone: Your account is now on the Free plan']);
    expect(await S.runExpiryJob(NOW + DAY)).toEqual({ reminded: 0, downgraded: 0 }); // already Free
  });

  it('a renewal (new end date) re-arms the reminders', async () => {
    owner('renewed', 'growth', 6, { planReminders: { d7: new Date(NOW - 30 * DAY).toISOString() } });
    expect((await S.runExpiryJob(NOW)).reminded).toBe(1);
  });
});
