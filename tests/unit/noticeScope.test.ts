import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Notices go to the PG they were published for (an owner can run several) and
 * only to residents living there now — not to other properties' residents or
 * to people who already moved out.
 */
const db = createFakeDb();
const notify = vi.fn(async (..._args: unknown[]) => {});
const email = vi.fn(async (..._args: unknown[]) => {});
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: async () => {}, recordSystemLog: async () => null }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: notify } }));
vi.mock('@/lib/server/services/residentEmail.service', () => ({ residentEmailService: { notice: email } }));
vi.mock('@/lib/server/services/push.service', () => ({ pushService: { sendToUser: vi.fn(async () => ({ sent: 0 })) } }));

const { noticesService } = await import('@/lib/server/services/notices.service');

const O = 'owner-1';
const ANNEXE = 'prop-annexe';

beforeEach(() => {
  db.reset();
  notify.mockClear();
  email.mockClear();
  db.seed('owners', O, { pgName: 'Sri Sai' });
  const t = (id: string, extra: Record<string, unknown>) =>
    db.seed('tenants', id, { ownerId: O, name: id, residentUid: `uid-${id}`, roomNumber: '101', deletedAt: null, createdAt: 1, ...extra });
  t('main-1', { propertyId: O });
  t('main-legacy', {}); // no propertyId → the main PG
  t('annexe-1', { propertyId: ANNEXE });
  t('annexe-left', { propertyId: ANNEXE, moveOutDate: '2026-11-28' });
});

const recipients = () => notify.mock.calls.map((c) => c[0]).sort();

describe('notice delivery scope', () => {
  it('an Annexe notice reaches only current Annexe residents', async () => {
    await noticesService.create({ ownerId: O, propertyId: ANNEXE, title: 'Water off', body: 'Sunday 7–11', audience: 'residents', createdBy: O });
    expect(recipients()).toEqual(['uid-annexe-1']);
  });

  it('a main-PG notice reaches main residents (incl. legacy ones without a property), not the Annexe', async () => {
    await noticesService.create({ ownerId: O, title: 'Rent due', body: 'by the 5th', audience: 'all', createdBy: O });
    expect(recipients()).toEqual(['uid-main-1', 'uid-main-legacy']);
  });

  it('a resident only sees notices of their own property', async () => {
    await noticesService.create({ ownerId: O, propertyId: ANNEXE, title: 'Annexe only', body: 'Gate closes early', audience: 'all', createdBy: O });
    await noticesService.create({ ownerId: O, title: 'Main only', body: 'Pest control Saturday', audience: 'all', createdBy: O });
    const annexeView = await noticesService.listForViewer(O, 'residents', { roomNumber: '101', propertyId: ANNEXE });
    const mainView = await noticesService.listForViewer(O, 'residents', { roomNumber: '101', propertyId: O });
    expect(annexeView.map((n) => n.title)).toEqual(['Annexe only']);
    expect(mainView.map((n) => n.title)).toEqual(['Main only']);
  });
});
