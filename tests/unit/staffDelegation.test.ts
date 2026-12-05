import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { FakeDb } from './helpers/fakeFirestore';
import { getPanelCookieNames } from '@/lib/constants/limits';

/**
 * Admin's per-PG "Staff delegation" switch (PG_FEATURES.STAFF), end to end on
 * the server: sign-in refuses staff of a switched-off PG with a clear message,
 * every staff API call is refused, switching it off ends live staff sessions,
 * and the owner can't re-enable / re-permission staff while it's off.
 */

const revoked: string[] = [];

vi.mock('@/lib/server/firebase-admin', async () => {
  const { createFakeDb } = await import('./helpers/fakeFirestore');
  // Token / cookie format in these tests: "<kind>:<uid>:<role>[:<ownerId>]".
  const claims = (s: string) => {
    const [, uid, role, ownerId] = s.split(':');
    return role === 'staff' ? { uid, role, ownerId } : { uid, role };
  };
  return {
    adminDb: createFakeDb(),
    adminAuth: {
      verifyIdToken: async (t: string) => claims(t),
      createSessionCookie: async (t: string) => `cookie:${t.split(':').slice(1).join(':')}`,
      verifySessionCookie: async (c: string) => claims(c),
      revokeRefreshTokens: async (uid: string) => {
        revoked.push(uid);
      },
      setCustomUserClaims: async () => {},
    },
  };
});
vi.mock('@/lib/server/api/withRateLimit', () => ({ withRateLimit: (h: (...a: unknown[]) => unknown) => h }));
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: async () => {}, recordSystemLog: async () => null }));

const { adminDb } = await import('@/lib/server/firebase-admin');
const db = adminDb as unknown as FakeDb;
const { POST: sessionPost } = await import('@/app/api/auth/session/route');
const { withAuth } = await import('@/lib/server/api/withAuth');
const { withErrorHandler } = await import('@/lib/server/api/withErrorHandler');
const { invalidatePgFeatures } = await import('@/lib/server/auth/entitlements');
const { adminPgService } = await import('@/lib/server/services/adminPg.service');
const { PATCH: staffPatch } = await import('@/app/api/staff/[staffUid]/route');

const OWNER = 'owner-1';
const STAFF = 'staff-1';

function login(uid: string, role: string, ownerId?: string) {
  return new NextRequest('http://localhost:3001/api/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken: ['token', uid, role, ownerId].filter(Boolean).join(':'), mode: 'login' }),
  });
}

function apiCall(uid: string, role: string, ownerId?: string, method = 'GET', body?: unknown) {
  const names = getPanelCookieNames('owner', 0);
  return new NextRequest('http://localhost:3001/api/x', {
    method,
    headers: {
      cookie: `${names.session}=${['cookie', uid, role, ownerId].filter(Boolean).join(':')}`,
      'x-pgpass-panel': 'owner',
      'x-pgpass-slot': '0',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

const staffEndpoint = withErrorHandler(withAuth(async () => NextResponse.json({ ok: true }), { roles: ['owner', 'staff'] }));

async function status(res: Promise<Response> | Response) {
  const r = await res;
  const j = (await r.json().catch(() => ({}))) as { code?: string; error?: string };
  return { status: r.status, code: j.code, error: j.error };
}

beforeEach(() => {
  db.reset();
  revoked.length = 0;
  invalidatePgFeatures(OWNER);
  db.seed('owners', OWNER, { name: 'Ramesh', pgName: 'Sri Sai', accountStatus: 'active' });
  db.seed('staff', STAFF, { ownerId: OWNER, name: 'Manjunath', accountStatus: 'active' });
});

const switchOff = () => {
  db.seed('owners', OWNER, { name: 'Ramesh', pgName: 'Sri Sai', accountStatus: 'active', features: { staff: false } });
  invalidatePgFeatures(OWNER);
};

describe('staff sign-in', () => {
  it('works while staff delegation is on', async () => {
    expect((await status(sessionPost(login(STAFF, 'staff', OWNER)))).status).toBe(200);
  });

  it('is refused with a clear message when the PG switched staff access off', async () => {
    switchOff();
    const r = await status(sessionPost(login(STAFF, 'staff', OWNER)));
    expect(r).toMatchObject({ status: 403, code: 'FEATURE_DISABLED' });
    expect(r.error).toMatch(/contact your PG owner/i);
  });

  it('is refused for a suspended / revoked staff member or a suspended PG', async () => {
    db.seed('staff', STAFF, { ownerId: OWNER, accountStatus: 'revoked' });
    expect(await status(sessionPost(login(STAFF, 'staff', OWNER)))).toMatchObject({ status: 403, code: 'STAFF_INACTIVE' });
    db.seed('staff', STAFF, { ownerId: OWNER, accountStatus: 'active' });
    db.seed('owners', OWNER, { accountStatus: 'suspended' });
    expect(await status(sessionPost(login(STAFF, 'staff', OWNER)))).toMatchObject({ status: 403, code: 'PG_INACTIVE' });
  });
});

describe('staff API calls', () => {
  it('pass while on, are refused once the switch is off — the owner is unaffected', async () => {
    expect((await status(staffEndpoint(apiCall(STAFF, 'staff', OWNER)))).status).toBe(200);
    switchOff();
    expect(await status(staffEndpoint(apiCall(STAFF, 'staff', OWNER)))).toMatchObject({ status: 403, code: 'FEATURE_DISABLED' });
    expect((await status(staffEndpoint(apiCall(OWNER, 'owner')))).status).toBe(200);
  });
});

describe('admin switching staff delegation off', () => {
  it("signs the PG's staff out at once", async () => {
    db.seed('staff', 'staff-2', { ownerId: OWNER, accountStatus: 'active', currentSessionId: 'sid-2' });
    db.seed('staff', 'other-staff', { ownerId: 'owner-2', accountStatus: 'active' });
    await adminPgService.setFeature({ ownerId: OWNER, feature: 'staff', enabled: false, actorUid: 'admin-1' });
    expect(revoked.sort()).toEqual(['staff-1', 'staff-2']);
    expect(String(db.read('staff', 'staff-2')?.currentSessionId)).toMatch(/^loggedout:/);
  });
});

describe('owner managing staff while it is off', () => {
  it('can suspend staff but not turn them back on', async () => {
    switchOff();
    const call = (statusValue: string) =>
      staffPatch(apiCall(OWNER, 'owner', undefined, 'PATCH', { status: statusValue }), { params: Promise.resolve({ staffUid: STAFF }) });
    expect((await status(call('suspended'))).status).toBe(200);
    expect(await status(call('active'))).toMatchObject({ status: 403, code: 'FEATURE_DISABLED' });
  });
});
