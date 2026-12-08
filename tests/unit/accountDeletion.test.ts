import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

/** DPDP self-serve account deletion (roadmap, 8 Dec 2026) — SOFT only. */
const db = createFakeDb();
const auth = { updateUser: vi.fn(async () => ({})), revokeRefreshTokens: vi.fn(async () => {}) };
const notify = vi.fn(async () => {});
const adminNotify = vi.fn(async () => {});
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: auth }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: vi.fn(async () => {}), recordSystemLog: vi.fn(async () => null) }));
vi.mock('@/lib/server/services/userNotifications.service', () => ({ userNotificationsService: { createForUser: notify } }));
vi.mock('@/lib/server/services/notifications.service', () => ({ notificationsService: { notify: adminNotify } }));

const { accountDeletionService } = await import('@/lib/server/services/accountDeletion.service');

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
  db.seed('residents', 'u1', { name: 'Arjun', phone: '9000000001', currentSessionId: 'sid-1' });
  db.seed('tenants', 't1', { ownerId: 'o1', residentUid: 'u1', name: 'Arjun', deletedAt: null });
  db.seed('rent_records', 't1_2026-12', { ownerId: 'o1', tenantId: 't1', status: 'paid' });
  db.seed('join_requests', 'j1', { residentId: 'u1', ownerId: 'o2', status: 'pending' });
  db.seed('join_requests', 'j2', { residentId: 'u1', ownerId: 'o3', status: 'completed' });
  db.seed('push_tokens', 'p1', { uid: 'u1', token: 'tok' });
  db.seed('owners', 'o1', { pgName: 'Green Valley' });
});

describe('resident deletes their own account', () => {
  it('disables login and signs out (no Auth delete), keeps every record, cancels open requests, tells the PG', async () => {
    const res = await accountDeletionService.deleteResidentAccount('u1', 'Moved city');
    expect(auth.updateUser).toHaveBeenCalledWith('u1', { disabled: true });
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('u1');
    expect(db.read('residents', 'u1')).toMatchObject({ accountStatus: 'deleted', deletionReason: 'Moved city', name: 'Arjun' });
    expect(String(db.read('residents', 'u1')?.currentSessionId)).toMatch(/^loggedout:/);
    expect(db.read('tenants', 't1')).toMatchObject({ residentUid: 'u1', name: 'Arjun' }); // PG's stay untouched
    expect(db.read('rent_records', 't1_2026-12')).toBeTruthy();
    expect(db.read('join_requests', 'j1')).toMatchObject({ status: 'cancelled', cancelReason: 'account_deleted' });
    expect(db.read('join_requests', 'j2')?.status).toBe('completed');
    expect(db.read('push_tokens', 'p1')).toMatchObject({ uid: 'deleted:u1' }); // unlinked, not deleted
    expect(notify).toHaveBeenCalledWith('o1', 'owner', expect.objectContaining({ title: 'Arjun deleted their PGPass app account' }));
    expect(res.staysNotified).toBe(1);
    expect(new Date(res.restoreUntil).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    await expect(accountDeletionService.deleteResidentAccount('u1')).rejects.toThrow(/already deleted/);
  });
});

describe('owner asks to close their PG account', () => {
  it('records a request for the admin (nothing closed), refuses a duplicate, can be withdrawn with history kept', async () => {
    await accountDeletionService.requestOwnerClosure('o1', 'Selling the PG');
    expect(db.read('owners', 'o1')?.closureRequest).toMatchObject({ reason: 'Selling the PG' });
    expect(adminNotify).toHaveBeenCalledWith(expect.objectContaining({ severity: 'high', relatedOwnerId: 'o1' }));
    await expect(accountDeletionService.requestOwnerClosure('o1', 'again')).rejects.toThrow(/already/);

    await accountDeletionService.withdrawOwnerClosure('o1');
    const o = db.read('owners', 'o1')!;
    expect(o.closureRequest).toBeNull();
    expect((o.closureHistory as Array<Record<string, unknown>>)[0]).toMatchObject({ reason: 'Selling the PG' });
    await expect(accountDeletionService.withdrawOwnerClosure('o1')).rejects.toThrow(/no closure request/);
  });
});
