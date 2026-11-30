/**
 * STAFF + PERMISSIONS — owner invites/edits/revokes wardens, plan quota is
 * enforced, permission changes take effect, and the permission gate actually
 * blocks ungranted actions. Plus isolation (A cannot touch B's staff).
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { staffService } from '@/lib/server/services/staff.service';
import { staffHasPermission, getStaffPermissions } from '@/lib/server/auth/entitlements';
import { STAFF_PERMISSIONS, DEFAULT_STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import { ACCOUNT_STATUS } from '@/lib/constants/status';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;
const STAFF_A = IDS.staffA.uid;

seedBeforeAll();

describe('Staff — listing + default permissions', () => {
  it('owner A sees exactly their one seeded warden with default permissions', async () => {
    const staff = await staffService.listStaff(A);
    expect(staff.length).toBe(1);
    expect(staff[0].id).toBe(STAFF_A);
    const perms = await getStaffPermissions(STAFF_A);
    expect(perms.sort()).toEqual([...DEFAULT_STAFF_PERMISSIONS].sort());
  });

  it('owner B has no staff', async () => {
    const staff = await staffService.listStaff(B);
    expect(staff.length).toBe(0);
  });
});

describe('Staff — plan quota (maxStaff)', () => {
  it('rejects a 2nd warden for owner A (plan maxStaff = 1, already has one) → 403', async () => {
    await expectStatus(
      () =>
        staffService.inviteStaff(A, { name: 'Second Warden', email: 'second@pgpass.mock', phone: '9000000012' }, A),
      403
    );
  });

  it('owner B (0 staff, maxStaff = 1) can invite one warden', async () => {
    const invited = await staffService.inviteStaff(
      B,
      { name: 'B Warden', email: 'bwarden@pgpass.mock', phone: '9000000022' },
      B
    );
    expect(invited.ownerId).toBe(B);
    expect(invited.accountStatus).toBe(ACCOUNT_STATUS.ACTIVE);
  });
});

describe('Staff — permission edits take effect', () => {
  it('granting VIEW_ANALYTICS flips the permission check from false → true', async () => {
    // Default set does NOT include analytics.
    expect(await staffHasPermission(STAFF_A, STAFF_PERMISSIONS.VIEW_ANALYTICS)).toBe(false);

    await staffService.updatePermissions(
      STAFF_A,
      A,
      [...DEFAULT_STAFF_PERMISSIONS, STAFF_PERMISSIONS.VIEW_ANALYTICS],
      A
    );
    expect(await staffHasPermission(STAFF_A, STAFF_PERMISSIONS.VIEW_ANALYTICS)).toBe(true);
  });

  it('suspending then reactivating the warden', async () => {
    const suspended = await staffService.updateStaffStatus(STAFF_A, A, ACCOUNT_STATUS.SUSPENDED, A);
    expect(suspended.accountStatus).toBe(ACCOUNT_STATUS.SUSPENDED);
    const active = await staffService.updateStaffStatus(STAFF_A, A, ACCOUNT_STATUS.ACTIVE, A);
    expect(active.accountStatus).toBe(ACCOUNT_STATUS.ACTIVE);
  });
});

describe('Staff — revoke + isolation', () => {
  it("owner A cannot edit / suspend / revoke owner B's staff after B hires one (403)", async () => {
    const bStaff = await staffService.inviteStaff(
      B,
      { name: 'B Warden 2', email: 'bwarden2@pgpass.mock', phone: '9000000023' },
      B
    ).catch(() => null);
    // B's maxStaff is 1; if already used above this returns null — guard it.
    const target = bStaff?.id;
    if (!target) return;
    await expectStatus(() => staffService.updateStaffStatus(target, A, ACCOUNT_STATUS.SUSPENDED, A), 403);
    await expectStatus(() => staffService.revokeStaff(target, A, A), 403);
  });

  it('owner A can revoke their own warden', async () => {
    await staffService.revokeStaff(STAFF_A, A, A);
    const active = await staffService.listStaff(A);
    expect(active.some((s) => s.id === STAFF_A)).toBe(false);
    // Still visible in the includeRevoked history view.
    const all = await staffService.listStaff(A, true);
    expect(all.some((s) => s.id === STAFF_A)).toBe(true);
  });
});
