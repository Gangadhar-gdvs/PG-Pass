import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import type { FakeDb } from './helpers/fakeFirestore';
import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_ID_COOKIE_NAME,
  PANEL_COOKIE_NAMES,
  RESIDENT_SESSION_COOKIE_NAME,
  RESIDENT_SESSION_ID_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  SESSION_ID_COOKIE_NAME,
  getPanelCookieNames,
  getSlotsIndicatorCookieName,
  panelForRole,
  parseAuthPanel,
  parsePanelSlot,
} from '@/lib/constants/limits';
import {
  inferPanelFromReferer,
  inferSlotFromReferer,
  pickSessionCookie,
  resolvePanelForLogout,
  resolvePanelOrder,
  resolveRequestedSlot,
  resolveSlotForLogout,
} from '@/lib/server/auth/panelCookies';

/**
 * Verifies panel-scoped auth isolation (`owner` vs `admin` vs `resident`):
 *  - Super Admin login never writes/overwrites owner `__session` / `__pgp_sid`
 *  - Owner login after Super Admin login does not trigger false 409 conflict
 *  - Logging out of one panel only clears/revokes that panel and leaves others active
 *  - `withAuth` cookie selection isolates simultaneous sessions while keeping 403 gating
 */

const revokedUids: string[] = [];

vi.mock('@/lib/server/firebase-admin', async () => {
  const { createFakeDb } = await import('./helpers/fakeFirestore');
  const fakeDb = createFakeDb();

  const decodeFakeToken = (token: string) => {
    // Format in tests: "token:<uid>:<role>" e.g. "token:admin1:admin" or "token:owner1:owner"
    const [, uid, role] = token.split(':');
    if (!uid || !role) throw new Error('Invalid test token');
    if (role === 'admin') return { uid, admin: true };
    return { uid, role };
  };

  return {
    adminDb: fakeDb,
    adminAuth: {
      verifyIdToken: async (idToken: string) => decodeFakeToken(idToken),
      createSessionCookie: async (idToken: string) => {
        const claims = decodeFakeToken(idToken);
        return `cookie:${claims.uid}:${claims.admin ? 'admin' : claims.role}`;
      },
      verifySessionCookie: async (sessionCookie: string) => {
        // Format in tests: "cookie:<uid>:<role>"
        const [, uid, role] = sessionCookie.split(':');
        if (!uid || !role) throw new Error('Invalid test cookie');
        if (role === 'admin') return { uid, admin: true };
        return { uid, role };
      },
      revokeRefreshTokens: async (uid: string) => {
        revokedUids.push(uid);
      },
    },
  };
});

vi.mock('@/lib/server/api/withRateLimit', () => ({
  withRateLimit: (handler: (...args: unknown[]) => unknown) => handler,
}));

vi.mock('@/lib/server/services/systemLogs.service', () => ({
  recordEvent: async () => {},
  recordSystemLog: async () => null,
}));

const { adminDb } = await import('@/lib/server/firebase-admin');
const { POST: sessionPost, DELETE: sessionDelete } = await import('@/app/api/auth/session/route');
const db = adminDb as unknown as FakeDb;

const callPost = async (req: NextRequest) => (await sessionPost(req)) as NextResponse;
const callDelete = async (req: NextRequest) => (await sessionDelete(req)) as NextResponse;

function cookieMapFrom(pairs: Record<string, string>) {
  return {
    get: (name: string) => (pairs[name] !== undefined ? { value: pairs[name] } : undefined),
  };
}

function cookieHeader(pairs: Record<string, string>): string {
  return Object.entries(pairs)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function makePostRequest(body: unknown, cookies: Record<string, string> = {}, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3001/api/auth/session', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(Object.keys(cookies).length ? { cookie: cookieHeader(cookies) } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function makeDeleteRequest(
  query = '',
  cookies: Record<string, string> = {},
  headers: Record<string, string> = {}
) {
  return new NextRequest(`http://localhost:3001/api/auth/session${query}`, {
    method: 'DELETE',
    headers: {
      ...(Object.keys(cookies).length ? { cookie: cookieHeader(cookies) } : {}),
      ...headers,
    },
  });
}

describe('Panel cookie resolution helpers', () => {
  it('maps roles and parses panels deterministically', () => {
    expect(panelForRole('admin')).toBe('admin');
    expect(panelForRole('resident')).toBe('resident');
    expect(panelForRole('tenant')).toBe('resident');
    expect(panelForRole('owner')).toBe('owner');
    expect(panelForRole('staff')).toBe('owner');
    expect(panelForRole(undefined)).toBe('owner');

    expect(parseAuthPanel('admin')).toBe('admin');
    expect(parseAuthPanel('owner')).toBe('owner');
    expect(parseAuthPanel('resident')).toBe('resident');
    expect(parseAuthPanel('other')).toBeNull();
  });

  it('assigns distinct session and session-id cookie names per panel', () => {
    const names = [
      PANEL_COOKIE_NAMES.owner.session,
      PANEL_COOKIE_NAMES.owner.sid,
      PANEL_COOKIE_NAMES.admin.session,
      PANEL_COOKIE_NAMES.admin.sid,
      PANEL_COOKIE_NAMES.resident.session,
      PANEL_COOKIE_NAMES.resident.sid,
    ];
    expect(new Set(names).size).toBe(6);
  });

  it('picks the matching panel cookie when admin, owner, and resident are all logged in simultaneously', () => {
    const allThreeCookies = cookieMapFrom({
      [SESSION_COOKIE_NAME]: 'owner_cookie',
      [SESSION_ID_COOKIE_NAME]: 'owner_sid',
      [ADMIN_SESSION_COOKIE_NAME]: 'admin_cookie',
      [ADMIN_SESSION_ID_COOKIE_NAME]: 'admin_sid',
      [RESIDENT_SESSION_COOKIE_NAME]: 'resident_cookie',
      [RESIDENT_SESSION_ID_COOKIE_NAME]: 'resident_sid',
    });

    const adminPick = pickSessionCookie(allThreeCookies, resolvePanelOrder({ roles: ['admin'] }));
    expect(adminPick?.panel).toBe('admin');
    expect(adminPick?.sessionCookie).toBe('admin_cookie');

    const ownerPick = pickSessionCookie(allThreeCookies, resolvePanelOrder({ roles: ['owner', 'staff'] }));
    expect(ownerPick?.panel).toBe('owner');
    expect(ownerPick?.sessionCookie).toBe('owner_cookie');
    expect(ownerPick?.sidCookie).toBe('owner_sid');

    const residentPick = pickSessionCookie(allThreeCookies, resolvePanelOrder({ roles: ['resident'] }));
    expect(residentPick?.panel).toBe('resident');
    expect(residentPick?.sessionCookie).toBe('resident_cookie');
    expect(residentPick?.sidCookie).toBe('resident_sid');

    const sharedFromAdmin = pickSessionCookie(
      allThreeCookies,
      resolvePanelOrder({
        roles: ['owner', 'staff', 'resident', 'tenant', 'admin'],
        headerPanel: 'admin',
      })
    );
    expect(sharedFromAdmin?.panel).toBe('admin');

    const sharedFromResidentReferer = pickSessionCookie(
      allThreeCookies,
      resolvePanelOrder({
        roles: ['owner', 'staff', 'resident', 'tenant', 'admin'],
        referer: 'http://localhost:3001/resident/home',
      })
    );
    expect(sharedFromResidentReferer?.panel).toBe('resident');
  });

  it('falls back to other active cookies when target panel is absent so role-gating returns 403 (not 401)', () => {
    const ownerOnly = cookieMapFrom({
      [SESSION_COOKIE_NAME]: 'owner_cookie',
      [SESSION_ID_COOKIE_NAME]: 'owner_sid',
    });
    const picked = pickSessionCookie(ownerOnly, resolvePanelOrder({ roles: ['admin'] }));
    expect(picked?.panel).toBe('owner');
    expect(picked?.sessionCookie).toBe('owner_cookie');

    const none = cookieMapFrom({});
    expect(pickSessionCookie(none, resolvePanelOrder({ roles: ['admin'] }))).toBeNull();
  });

  it('infers logout panel from query param, header, or referer', () => {
    expect(inferPanelFromReferer('http://localhost:3001/admin')).toBe('admin');
    expect(inferPanelFromReferer('http://localhost:3001/resident/home')).toBe('resident');
    expect(inferPanelFromReferer('http://localhost:3001/dashboard')).toBe('owner');

    expect(resolvePanelForLogout({ queryPanel: 'admin' })).toBe('admin');
    expect(resolvePanelForLogout({ headerPanel: 'resident' })).toBe('resident');
    expect(resolvePanelForLogout({ referer: 'http://localhost:3001/admin' })).toBe('admin');
    expect(resolvePanelForLogout({})).toBe('owner');
  });
});

describe('/api/auth/session multi-panel isolation', () => {
  beforeEach(() => {
    db.reset();
    revokedUids.length = 0;
  });

  it('allows logging in as Super Admin and then Owner in another tab without false 409 or overwriting cookies', async () => {
    // 1. Login as Super Admin
    const adminRes = await callPost(makePostRequest({ idToken: 'token:admin1:admin', mode: 'login' }));
    expect(adminRes.status).toBe(200);
    const adminBody = await adminRes.json();
    expect(adminBody).toMatchObject({ success: true, uid: 'admin1', role: 'admin', panel: 'admin' });

    const adminCookie = adminRes.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value || '';
    const adminSid = adminRes.cookies.get(ADMIN_SESSION_ID_COOKIE_NAME)?.value || '';
    expect(adminCookie).toBe('cookie:admin1:admin');
    expect(adminSid.length).toBeGreaterThan(0);
    // Admin login must NOT touch owner cookies
    expect(adminRes.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(adminRes.cookies.get(SESSION_ID_COOKIE_NAME)).toBeUndefined();

    // 2. Now log in as Owner in a second tab (browser sends Admin cookies along with request)
    const ownerRes = await callPost(
      makePostRequest(
        { idToken: 'token:owner1:owner', mode: 'login' },
        {
          [ADMIN_SESSION_COOKIE_NAME]: adminCookie,
          [ADMIN_SESSION_ID_COOKIE_NAME]: adminSid,
        }
      )
    );
    expect(ownerRes.status).toBe(200);
    const ownerBody = await ownerRes.json();
    expect(ownerBody).toMatchObject({ success: true, uid: 'owner1', role: 'owner', panel: 'owner' });

    const ownerCookie = ownerRes.cookies.get(SESSION_COOKIE_NAME)?.value || '';
    const ownerSid = ownerRes.cookies.get(SESSION_ID_COOKIE_NAME)?.value || '';
    expect(ownerCookie).toBe('cookie:owner1:owner');
    expect(ownerSid.length).toBeGreaterThan(0);
    // Owner login must NOT touch admin cookies
    expect(ownerRes.cookies.get(ADMIN_SESSION_COOKIE_NAME)).toBeUndefined();
    expect(ownerRes.cookies.get(ADMIN_SESSION_ID_COOKIE_NAME)).toBeUndefined();

    // 3. Super Admin logs in again later while Owner is active — Owner's `__pgp_sid` stays untouched,
    //    so Owner refreshing / re-logging in on this browser still matches `owners/owner1.currentSessionId`.
    const adminRes2 = await callPost(
      makePostRequest(
        { idToken: 'token:admin1:admin', mode: 'login' },
        {
          [SESSION_COOKIE_NAME]: ownerCookie,
          [SESSION_ID_COOKIE_NAME]: ownerSid,
          [ADMIN_SESSION_COOKIE_NAME]: adminCookie,
          [ADMIN_SESSION_ID_COOKIE_NAME]: adminSid,
        }
      )
    );
    expect(adminRes2.status).toBe(200);
    expect(adminRes2.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(adminRes2.cookies.get(SESSION_ID_COOKIE_NAME)).toBeUndefined();

    // Owner logging in again on same browser succeeds with 200 (no false ACTIVE_SESSION_EXISTS)
    const ownerRes2 = await callPost(
      makePostRequest(
        { idToken: 'token:owner1:owner', mode: 'login' },
        {
          [SESSION_COOKIE_NAME]: ownerCookie,
          [SESSION_ID_COOKIE_NAME]: ownerSid,
          [ADMIN_SESSION_COOKIE_NAME]: adminCookie,
          [ADMIN_SESSION_ID_COOKIE_NAME]: adminSid,
        }
      )
    );
    expect(ownerRes2.status).toBe(200);
  });

  it('enforces single-active-session ONLY for the same non-admin account on a different device', async () => {
    const first = await callPost(makePostRequest({ idToken: 'token:owner1:owner', mode: 'login' }));
    expect(first.status).toBe(200);

    // Different browser / no owner sid cookie triggers 409 ACTIVE_SESSION_EXISTS
    const secondDevice = await callPost(
      makePostRequest({ idToken: 'token:owner1:owner', mode: 'login' })
    );
    expect(secondDevice.status).toBe(409);
    const conflict = await secondDevice.json();
    expect(conflict.code).toBe('ACTIVE_SESSION_EXISTS');

    // Explicit takeover succeeds
    const takeover = await callPost(
      makePostRequest({ idToken: 'token:owner1:owner', mode: 'login', takeover: true })
    );
    expect(takeover.status).toBe(200);

    // A completely different owner account does NOT collide
    const otherOwner = await callPost(
      makePostRequest({ idToken: 'token:owner2:owner', mode: 'login' })
    );
    expect(otherOwner.status).toBe(200);
  });

  it('logout clears and revokes ONLY the targeted panel, leaving other logged-in panels active', async () => {
    // Seed active owner + resident sessions and all three browser cookies
    const adminLogin = await callPost(makePostRequest({ idToken: 'token:admin1:admin', mode: 'login' }));
    const ownerLogin = await callPost(makePostRequest({ idToken: 'token:owner1:owner', mode: 'login' }));
    const residentLogin = await callPost(makePostRequest({ idToken: 'token:res1:resident', mode: 'login' }));

    const jar: Record<string, string> = {
      [ADMIN_SESSION_COOKIE_NAME]: adminLogin.cookies.get(ADMIN_SESSION_COOKIE_NAME)!.value,
      [ADMIN_SESSION_ID_COOKIE_NAME]: adminLogin.cookies.get(ADMIN_SESSION_ID_COOKIE_NAME)!.value,
      [SESSION_COOKIE_NAME]: ownerLogin.cookies.get(SESSION_COOKIE_NAME)!.value,
      [SESSION_ID_COOKIE_NAME]: ownerLogin.cookies.get(SESSION_ID_COOKIE_NAME)!.value,
      [RESIDENT_SESSION_COOKIE_NAME]: residentLogin.cookies.get(RESIDENT_SESSION_COOKIE_NAME)!.value,
      [RESIDENT_SESSION_ID_COOKIE_NAME]: residentLogin.cookies.get(RESIDENT_SESSION_ID_COOKIE_NAME)!.value,
    };

    // 1. Logout Owner ONLY -> Owner cookies cleared, owner1 revoked & currentSessionId removed,
    //    while Admin & Resident cookies/sessions remain intact.
    const ownerLogout = await callDelete(makeDeleteRequest('?panel=owner', jar));
    expect(ownerLogout.status).toBe(200);
    expect(ownerLogout.cookies.get(SESSION_COOKIE_NAME)?.value).toBe('');
    expect(ownerLogout.cookies.get(SESSION_COOKIE_NAME)?.maxAge).toBe(0);
    expect(ownerLogout.cookies.get(SESSION_ID_COOKIE_NAME)?.value).toBe('');
    expect(ownerLogout.cookies.get(ADMIN_SESSION_COOKIE_NAME)).toBeUndefined();
    expect(ownerLogout.cookies.get(RESIDENT_SESSION_COOKIE_NAME)).toBeUndefined();
    expect(revokedUids).toEqual(['owner1']);
    expect((await db.collection('owners').doc('owner1').get()).data()?.currentSessionId).toMatch(
      /^loggedout:/ // logout tombstone: every old cookie for this account is dead
    );
    expect((await db.collection('residents').doc('res1').get()).data()?.currentSessionId).toBe(
      jar[RESIDENT_SESSION_ID_COOKIE_NAME]
    );

    // 2. Logout Admin ONLY -> Admin cookies cleared, only admin1 added to revokedUids,
    //    Resident remains untouched.
    revokedUids.length = 0;
    const adminLogout = await callDelete(makeDeleteRequest('?panel=admin', jar));
    expect(adminLogout.status).toBe(200);
    expect(adminLogout.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value).toBe('');
    expect(adminLogout.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.maxAge).toBe(0);
    expect(adminLogout.cookies.get(ADMIN_SESSION_ID_COOKIE_NAME)?.value).toBe('');
    expect(adminLogout.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(adminLogout.cookies.get(RESIDENT_SESSION_COOKIE_NAME)).toBeUndefined();
    expect(revokedUids).toEqual(['admin1']);
    expect((await db.collection('residents').doc('res1').get()).data()?.currentSessionId).toBe(
      jar[RESIDENT_SESSION_ID_COOKIE_NAME]
    );

    // 3. Logout Resident ONLY -> Resident cookies cleared, only res1 revoked
    revokedUids.length = 0;
    const resLogout = await callDelete(makeDeleteRequest('?panel=resident', jar));
    expect(resLogout.status).toBe(200);
    expect(resLogout.cookies.get(RESIDENT_SESSION_COOKIE_NAME)?.value).toBe('');
    expect(resLogout.cookies.get(RESIDENT_SESSION_COOKIE_NAME)?.maxAge).toBe(0);
    expect(resLogout.cookies.get(ADMIN_SESSION_COOKIE_NAME)).toBeUndefined();
    expect(resLogout.cookies.get(SESSION_COOKIE_NAME)).toBeUndefined();
    expect(revokedUids).toEqual(['res1']);
    expect((await db.collection('residents').doc('res1').get()).data()?.currentSessionId).toMatch(
      /^loggedout:/ // logout tombstone: every old cookie for this account is dead
    );
  });

  it('allows multiple accounts in the SAME panel (Owner, Resident, Admin) in one browser without overwriting or cross-logout', async () => {
    // 1. Owner A logs in -> gets slot 0
    const o1Res = await callPost(makePostRequest({ idToken: 'token:owner1:owner', mode: 'login' }));
    expect(o1Res.status).toBe(200);
    expect((await o1Res.json()).slot).toBe(0);
    const o1Cookies = getPanelCookieNames('owner', 0);
    const jar: Record<string, string> = {
      [o1Cookies.session]: o1Res.cookies.get(o1Cookies.session)!.value,
      [o1Cookies.sid]: o1Res.cookies.get(o1Cookies.sid)!.value,
    };
    expect(o1Res.cookies.get(getSlotsIndicatorCookieName('owner'))?.value).toBe('0');

    // 2. Owner B logs in on another tab of the SAME browser -> gets slot 1, leaves Owner A untouched
    const o2Res = await callPost(makePostRequest({ idToken: 'token:owner2:owner', mode: 'login' }, jar));
    expect(o2Res.status).toBe(200);
    expect((await o2Res.json()).slot).toBe(1);
    const o2Cookies = getPanelCookieNames('owner', 1);
    expect(o2Res.cookies.get(o1Cookies.session)).toBeUndefined();
    expect(o2Res.cookies.get(o1Cookies.sid)).toBeUndefined();
    jar[o2Cookies.session] = o2Res.cookies.get(o2Cookies.session)!.value;
    jar[o2Cookies.sid] = o2Res.cookies.get(o2Cookies.sid)!.value;
    expect(o2Res.cookies.get(getSlotsIndicatorCookieName('owner'))?.value).toBe('0,1');

    // 3. Re-logging into Owner A reuses slot 0 cleanly (no duplicate slot, no 409)
    const o1Relogin = await callPost(
      makePostRequest({ idToken: 'token:owner1:owner', mode: 'login' }, jar)
    );
    expect(o1Relogin.status).toBe(200);
    expect((await o1Relogin.json()).slot).toBe(0);
    jar[o1Cookies.session] = o1Relogin.cookies.get(o1Cookies.session)!.value;
    jar[o1Cookies.sid] = o1Relogin.cookies.get(o1Cookies.sid)!.value;

    // 4. Owner C & Owner D fill slots 2 & 3; a 5th distinct account fails safely with MAX_BROWSER_ACCOUNTS instead of clobbering Owner A
    const o3Res = await callPost(makePostRequest({ idToken: 'token:owner3:owner', mode: 'login' }, jar));
    expect(o3Res.status).toBe(200);
    expect((await o3Res.json()).slot).toBe(2);
    const o3Cookies = getPanelCookieNames('owner', 2);
    jar[o3Cookies.session] = o3Res.cookies.get(o3Cookies.session)!.value;
    jar[o3Cookies.sid] = o3Res.cookies.get(o3Cookies.sid)!.value;

    const o4Res = await callPost(makePostRequest({ idToken: 'token:owner4:owner', mode: 'login' }, jar));
    expect(o4Res.status).toBe(200);
    expect((await o4Res.json()).slot).toBe(3);
    const o4Cookies = getPanelCookieNames('owner', 3);
    jar[o4Cookies.session] = o4Res.cookies.get(o4Cookies.session)!.value;
    jar[o4Cookies.sid] = o4Res.cookies.get(o4Cookies.sid)!.value;

    const o5Res = await callPost(makePostRequest({ idToken: 'token:owner5:owner', mode: 'login' }, jar));
    expect(o5Res.status).toBe(409);
    expect((await o5Res.json()).code).toBe('MAX_BROWSER_ACCOUNTS');

    // 5. Same isolation holds for Admin (admin1 slot 0, admin2 slot 1) & Resident (res1 slot 0, res2 slot 1)
    const a1Res = await callPost(makePostRequest({ idToken: 'token:admin1:admin', mode: 'login' }, jar));
    expect(a1Res.status).toBe(200);
    expect((await a1Res.json()).slot).toBe(0);
    const a1Cookies = getPanelCookieNames('admin', 0);
    jar[a1Cookies.session] = a1Res.cookies.get(a1Cookies.session)!.value;
    jar[a1Cookies.sid] = a1Res.cookies.get(a1Cookies.sid)!.value;

    const a2Res = await callPost(makePostRequest({ idToken: 'token:admin2:admin', mode: 'login' }, jar));
    expect(a2Res.status).toBe(200);
    expect((await a2Res.json()).slot).toBe(1);
    const a2Cookies = getPanelCookieNames('admin', 1);
    jar[a2Cookies.session] = a2Res.cookies.get(a2Cookies.session)!.value;
    jar[a2Cookies.sid] = a2Res.cookies.get(a2Cookies.sid)!.value;

    const r1Res = await callPost(makePostRequest({ idToken: 'token:res1:resident', mode: 'login' }, jar));
    expect(r1Res.status).toBe(200);
    expect((await r1Res.json()).slot).toBe(0);
    const r1Cookies = getPanelCookieNames('resident', 0);
    jar[r1Cookies.session] = r1Res.cookies.get(r1Cookies.session)!.value;
    jar[r1Cookies.sid] = r1Res.cookies.get(r1Cookies.sid)!.value;

    const r2Res = await callPost(makePostRequest({ idToken: 'token:res2:resident', mode: 'login' }, jar));
    expect(r2Res.status).toBe(200);
    expect((await r2Res.json()).slot).toBe(1);
    const r2Cookies = getPanelCookieNames('resident', 1);
    jar[r2Cookies.session] = r2Res.cookies.get(r2Cookies.session)!.value;
    jar[r2Cookies.sid] = r2Res.cookies.get(r2Cookies.sid)!.value;

    // 6. Logout Owner B (slot 1) ONLY -> Owner A, C, D, Admins, and Residents all stay active!
    revokedUids.length = 0;
    const o2Logout = await callDelete(makeDeleteRequest('?panel=owner&slot=1', jar));
    expect(o2Logout.status).toBe(200);
    expect(o2Logout.cookies.get(o2Cookies.session)?.value).toBe('');
    expect(o2Logout.cookies.get(o2Cookies.session)?.maxAge).toBe(0);
    expect(o2Logout.cookies.get(o1Cookies.session)).toBeUndefined();
    expect(o2Logout.cookies.get(getSlotsIndicatorCookieName('owner'))?.value).toBe('0,2,3');
    expect(revokedUids).toEqual(['owner2']);
    expect((await db.collection('owners').doc('owner1').get()).data()?.currentSessionId).toBe(
      jar[o1Cookies.sid]
    );
    expect((await db.collection('owners').doc('owner2').get()).data()?.currentSessionId).toMatch(
      /^loggedout:/ // logout tombstone: every old cookie for this account is dead
    );
    expect((await db.collection('residents').doc('res2').get()).data()?.currentSessionId).toBe(
      jar[r2Cookies.sid]
    );

    // Reflect removal of Owner B cookie in jar; verify strict slot lookup fails closed (null -> 401), NEVER leaking Owner A!
    delete jar[o2Cookies.session];
    delete jar[o2Cookies.sid];
    const strictMiss = pickSessionCookie(
      cookieMapFrom(jar),
      resolvePanelOrder({ roles: ['owner', 'staff'], headerPanel: 'owner' }),
      { requestedSlot: 1, strictSlotOnPanel: 'owner' }
    );
    expect(strictMiss).toBeNull();

    // Verify Owner A (slot 0) & Referer slot resolution (?pgp_u=2 -> slot 2) still resolve to their own sessions
    const o1Pick = pickSessionCookie(
      cookieMapFrom(jar),
      resolvePanelOrder({ roles: ['owner', 'staff'], headerPanel: 'owner' }),
      { requestedSlot: 0, strictSlotOnPanel: 'owner' }
    );
    expect(o1Pick?.sessionCookie).toBe(jar[o1Cookies.session]);

    const refSlot = resolveRequestedSlot({ referer: 'http://localhost:3001/dashboard?pgp_u=2' });
    expect(refSlot).toBe(2);
    expect(inferSlotFromReferer('http://localhost:3001/admin?pgp_u=1')).toBe(1);
    expect(parsePanelSlot('3')).toBe(3);
    expect(resolveSlotForLogout({ referer: 'http://localhost:3001/resident/home?pgp_u=1' })).toBe(1);

    // 7. Logout Admin 2 (slot 1) -> Admin 1 (slot 0) untouched
    revokedUids.length = 0;
    const a2Logout = await callDelete(makeDeleteRequest('?panel=admin&slot=1', jar));
    expect(a2Logout.status).toBe(200);
    expect(a2Logout.cookies.get(a2Cookies.session)?.maxAge).toBe(0);
    expect(a2Logout.cookies.get(a1Cookies.session)).toBeUndefined();
    expect(a2Logout.cookies.get(getSlotsIndicatorCookieName('admin'))?.value).toBe('0');
    expect(revokedUids).toEqual(['admin2']);

    // 8. Logout Resident 1 (slot 0) -> Resident 2 (slot 1) untouched
    revokedUids.length = 0;
    const r1Logout = await callDelete(makeDeleteRequest('?panel=resident&slot=0', jar));
    expect(r1Logout.status).toBe(200);
    expect(r1Logout.cookies.get(r1Cookies.session)?.maxAge).toBe(0);
    expect(r1Logout.cookies.get(r2Cookies.session)).toBeUndefined();
    expect(r1Logout.cookies.get(getSlotsIndicatorCookieName('resident'))?.value).toBe('1');
    expect(revokedUids).toEqual(['res1']);
    expect((await db.collection('residents').doc('res2').get()).data()?.currentSessionId).toBe(
      jar[r2Cookies.sid]
    );
  });
});
