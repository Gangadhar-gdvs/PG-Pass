import { NextRequest, NextResponse } from 'next/server';
import { PG_FEATURES } from '@/lib/constants/permissions';
import { randomUUID } from 'crypto';
import { adminAuth, adminDb } from '@/lib/server/firebase-admin';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import {
  AuthPanel,
  PANEL_SLOTS,
  PANEL_SLOT_QUERY_PARAM,
  PanelSlot,
  SESSION_COOKIE_NAME,
  SESSION_ID_COOKIE_NAME,
  SESSION_MAX_AGE_DAYS,
  encodeSlotsIndicator,
  getPanelCookieNames,
  getSlotsIndicatorCookieName,
  panelForRole,
  parsePanelSlot,
} from '@/lib/constants/limits';
import {
  listPresentSlots,
  resolvePanelForLogout,
  resolveRequestedSlot,
  resolveSlotForLogout,
} from '@/lib/server/auth/panelCookies';
import {
  getActiveSessionId,
  setActiveSession,
  clearActiveSession,
  isSessionCurrent,
} from '@/lib/server/auth/sessionRegistry';

type Role = 'owner' | 'staff' | 'admin' | 'tenant' | 'resident';

// POST: Exchange Firebase ID token for httpOnly session cookie.
//
// Body:
//   { idToken, mode?: 'login' | 'refresh', takeover?: boolean, device?: string }
//
// - mode 'login'   → explicit sign-in. If another device already holds the
//                    active session and `takeover` is not set, responds 409
//                    so the client can ask the user to confirm kicking it.
//                    With `takeover: true` it registers this device and the
//                    other device is superseded (logged out) on its next call.
// - mode 'refresh' → background re-sync (useAuth). Never takes over: if this
//                    device was already superseded it responds 401 so the tab
//                    logs itself out instead of silently reclaiming the session.
// The handler itself; wrapped below with a mode-specific rate limit.
type SessionBody = {
  idToken?: string;
  mode?: 'login' | 'refresh';
  takeover?: boolean;
  device?: string;
  slot?: number | string;
};

// The body is read ONCE in POST below and passed in (9 Dec 2026): reading a
// clone first and then the original intermittently gave an empty second read on
// a cold start, failing the sign-in with "Invalid JSON body".
const postSession = async (req: NextRequest, ctx: { body: SessionBody | null }) => {
      const body = ctx.body;
      if (!body || typeof body !== 'object') {
        throw new AppError(400, 'Invalid JSON body');
      }

      const idToken = body.idToken;
      if (!idToken || typeof idToken !== 'string') {
        throw new AppError(400, 'Missing idToken');
      }
      const mode = body.mode === 'login' ? 'login' : 'refresh';

      // 1. Verify Firebase ID token. `checkRevoked = false` avoids an extra
      // network round-trip to the Firebase Auth backend: at login the client SDK
      // minted this token seconds ago, so a revocation check adds latency with no
      // real benefit. Revocation is still enforced at logout (we revoke refresh
      // tokens) and on every protected request via the session cookie.
      let decodedToken;
      try {
        decodedToken = await adminAuth.verifyIdToken(idToken, false);
      } catch {
        throw new AppError(401, 'Invalid or expired ID token');
      }

      // 2. Check suspension
      if (decodedToken.suspended === true) {
        throw new AppError(403, 'Account is suspended');
      }

      const uid = decodedToken.uid;
      const role: Role = decodedToken.admin ? 'admin' : ((decodedToken.role as Role) || 'owner');
      const panel: AuthPanel = panelForRole(role);
      const requestedSlot =
        parsePanelSlot(body.slot) ??
        resolveRequestedSlot({
          headerSlot: req.headers.get('x-pgpass-slot'),
          querySlot: req.nextUrl.searchParams.get(PANEL_SLOT_QUERY_PARAM),
          referer: req.headers.get('referer'),
        });

      // Inspect existing cookies across slots `0..3` for this panel so we can
      // preserve every other signed-in account in its own slot without ever
      // overwriting another account on the same browser.
      const activeSlotMap = new Map<PanelSlot, { uid: string }>();
      let uidSlot: PanelSlot | null = null;
      let freeSlot: PanelSlot | null = null;

      await Promise.all(
        PANEL_SLOTS.map(async (slot) => {
          const rawCookie = req.cookies.get(getPanelCookieNames(panel, slot).session)?.value;
          if (!rawCookie) return;
          try {
            const claims = await adminAuth.verifySessionCookie(rawCookie, false);
            activeSlotMap.set(slot, { uid: claims.uid });
          } catch {
            // Expired/corrupt cookie counts as a free slot.
          }
        })
      );

      for (const slot of PANEL_SLOTS) {
        const entry = activeSlotMap.get(slot);
        if (!entry && freeSlot === null) freeSlot = slot;
        if (entry?.uid === uid && uidSlot === null) uidSlot = slot;
      }

      let assignedSlot: PanelSlot;
      if (mode === 'refresh') {
        if (requestedSlot !== null) {
          const currentHolder = activeSlotMap.get(requestedSlot);
          if (currentHolder && currentHolder.uid !== uid) {
            throw new AppError(
              409,
              'This tab session no longer matches the signed-in account',
              'SESSION_SUPERSEDED'
            );
          }
          assignedSlot = requestedSlot;
        } else if (uidSlot !== null) {
          assignedSlot = uidSlot;
        } else {
          throw new AppError(409, 'No active session to refresh', 'SESSION_SUPERSEDED');
        }
      } else {
        if (uidSlot !== null) {
          assignedSlot = uidSlot;
        } else if (requestedSlot !== null && !activeSlotMap.has(requestedSlot)) {
          assignedSlot = requestedSlot;
        } else if (freeSlot !== null) {
          assignedSlot = freeSlot;
        } else {
          throw new AppError(
            409,
            'Up to 4 accounts can stay signed in at once in this browser. Please sign out one account first.',
            'MAX_BROWSER_ACCOUNTS'
          );
        }
      }

      const cookieNames = getPanelCookieNames(panel, assignedSlot);
      const existingSid = req.cookies.get(cookieNames.sid)?.value;
      const expiresInMs = SESSION_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

      // 3 + 4 + 6. The owner account-status read, the active-session lookup, and
      // minting the session cookie are all independent — run them CONCURRENTLY so
      // we pay one cross-region round-trip instead of three in series. Each result
      // is validated below in its original order.
      const [ownerDoc, activeSid, sessionCookie] = await Promise.all([
        role === 'owner'
          ? adminDb.collection('owners').doc(uid).get()
          : Promise.resolve(null),
        getActiveSessionId(role, uid),
        adminAuth.createSessionCookie(idToken, { expiresIn: expiresInMs }).catch(() => null),
      ]);

      // 3. Verify accountStatus in Firestore if owner.
      if (ownerDoc && ownerDoc.exists) {
        const ownerData = ownerDoc.data();
        if (ownerData?.accountStatus && ownerData.accountStatus !== 'active') {
          throw new AppError(403, 'Account is not active');
        }
      }
      // 3b. Staff: their own account, their PG and the PG's staff access must all
      // be on — otherwise sign-in "worked" but every screen then failed.
      if (role === 'staff') await assertStaffCanSignIn(uid, decodedToken.ownerId as string | undefined);

      if (mode === 'refresh') {
        // Background re-sync must not reclaim a session taken over elsewhere, and
        // must never MINT a new session. A refresh with no existing session-id
        // cookie is not a legitimate active device (e.g. a second tab racing the
        // login tab) — reject it so it can't clobber the real login's sid.
        // Admins are exempt from single-active-session tracking.
        if (role !== 'admin') {
          if (!existingSid) {
            throw new AppError(409, 'No active session to refresh', 'SESSION_SUPERSEDED');
          }
          const current = await isSessionCurrent(role, uid, existingSid);
          if (!current) {
            throw new AppError(409, 'This session was signed out on another device', 'SESSION_SUPERSEDED');
          }
        }
      } else {
        // Explicit login. If a DIFFERENT device already holds the session and
        // the user hasn't confirmed takeover, ask first.
        if (activeSid && activeSid !== existingSid && !body.takeover) {
          return NextResponse.json(
            {
              error: 'Already signed in on another device',
              code: 'ACTIVE_SESSION_EXISTS',
            },
            { status: 409 }
          );
        }
      }

      // 5. Decide this device's session id.
      // - refresh: keep the existing (already-validated) id (guaranteed present for tracked roles).
      // - login:   mint a fresh id (so the previous device is superseded).
      const sessionId =
        mode === 'refresh' && existingSid ? existingSid : randomUUID();

      // 6. The session cookie was minted in the parallel batch above.
      if (!sessionCookie) {
        throw new AppError(500, 'Failed to create session cookie');
      }

      // 7. Register this device as the active session (login or first refresh).
      if (mode === 'login' || !activeSid) {
        await setActiveSession(role, uid, sessionId, body.device);
      }

      const response = NextResponse.json({
        success: true,
        uid,
        role,
        panel,
        slot: assignedSlot,
      });

      const maxAge = SESSION_MAX_AGE_DAYS * 24 * 60 * 60;
      const cookieBase = {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax' as const,
        path: '/',
        maxAge,
      };
      response.cookies.set({ name: cookieNames.session, value: sessionCookie, ...cookieBase });
      response.cookies.set({ name: cookieNames.sid, value: sessionId, ...cookieBase });

      const nextOccupied = new Set<PanelSlot>(activeSlotMap.keys());
      nextOccupied.add(assignedSlot);
      response.cookies.set({
        name: getSlotsIndicatorCookieName(panel),
        value: encodeSlotsIndicator(nextOccupied),
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge,
      });

      // Pre-fix cleanup: if an Admin or Resident signs in after previously holding
      // a legacy shared `__session` cookie from before panel cookie isolation,
      // clear that stale legacy cookie ONLY when it verified as the same panel.
      if (panel !== 'owner') {
        const legacyCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
        if (legacyCookie) {
          try {
            const legacyClaims = await adminAuth.verifySessionCookie(legacyCookie, false);
            const legacyRole: Role = legacyClaims.admin
              ? 'admin'
              : ((legacyClaims.role as Role) || 'owner');
            if (panelForRole(legacyRole) === panel) {
              const clear = {
                value: '',
                maxAge: 0,
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax' as const,
                path: '/',
              };
              response.cookies.set({ name: SESSION_COOKIE_NAME, ...clear });
              response.cookies.set({ name: SESSION_ID_COOKIE_NAME, ...clear });
            }
          } catch {
            // Ignore malformed legacy cookie; never risk clearing an owner session.
          }
        }
      }

      return response;
};

// Rate limits (R-A7). Explicit sign-ins keep a Firestore-backed per-IP budget
// (consistent across server instances). It is 60/min, not 10: a whole PG signs
// up on one Wi-Fi IP on onboarding day, and Jio/Airtel carrier NAT puts
// thousands of phones behind one address (scale audit S9). Password guessing
// is stopped by Firebase Auth itself — this route only accepts a valid ID token. Background
// refreshes (`useAuth`, one per fresh page) get their OWN budget so a few open
// tabs on shared PG Wi-Fi / carrier NAT can't lock real sign-ins out. Refresh
// can't mint a session without a valid ID token AND this device's current
// session id, so a looser per-instance limit is safe there.
const loginLimited = withRateLimit(postSession, { tier: 'sensitive', key: 'ip', maxRequests: 60, windowSeconds: 60 });
const refreshLimited = withRateLimit(postSession, {
  tier: 'standard',
  key: 'ip',
  maxRequests: 60,
  windowSeconds: 60,
  bucket: 'refresh',
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  // Read + parse the body once; the mode picks the rate-limit bucket. The
  // handler treats anything but 'login' as a refresh; unreadable bodies take the
  // strict bucket (the handler then rejects them with 400).
  let body: SessionBody | null = null;
  try {
    body = JSON.parse(await req.text()) as SessionBody;
  } catch {
    body = null;
  }
  const mode = body && typeof body === 'object' ? body.mode : undefined;
  return body && mode !== 'login' ? refreshLimited(req, { body }) : loginLimited(req, { body });
});

// DELETE: Sign out ONLY the calling account slot within the calling panel
// (`owner`, `admin`, or `resident`). Leaves all other accounts in the same
// panel (slots `0..3`) and all other panels untouched.
export const DELETE = withErrorHandler(async (req: NextRequest) => {
  const targetPanel = resolvePanelForLogout({
    queryPanel: req.nextUrl.searchParams.get('panel'),
    headerPanel: req.headers.get('x-pgpass-panel'),
    referer: req.headers.get('referer'),
  });
  const targetSlot = resolveSlotForLogout({
    querySlot: req.nextUrl.searchParams.get('slot'),
    headerSlot: req.headers.get('x-pgpass-slot'),
    referer: req.headers.get('referer'),
  });
  const cookieNames = getPanelCookieNames(targetPanel, targetSlot);

  // Best-effort: identify ONLY this slot's user so we revoke only their session.
  const sessionCookie = req.cookies.get(cookieNames.session)?.value;
  if (sessionCookie) {
    try {
      const claims = await adminAuth.verifySessionCookie(sessionCookie, false);
      const role: Role = claims.admin ? 'admin' : ((claims.role as Role) || 'owner');
      await clearActiveSession(role, claims.uid);
      await adminAuth.revokeRefreshTokens(claims.uid).catch(() => {});
    } catch {
      // Expired/invalid cookie — nothing to revoke; still clear local cookies.
    }
  }

  const response = NextResponse.json({
    success: true,
    panel: targetPanel,
    slot: targetSlot,
  });
  const clear = {
    value: '',
    maxAge: 0,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
  };
  response.cookies.set({ name: cookieNames.session, ...clear });
  response.cookies.set({ name: cookieNames.sid, ...clear });

  const remainingSlots = listPresentSlots(req.cookies, targetPanel).filter(
    (s) => s !== targetSlot
  );
  const indicatorName = getSlotsIndicatorCookieName(targetPanel);
  if (remainingSlots.length === 0) {
    response.cookies.set({
      name: indicatorName,
      value: '',
      maxAge: 0,
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
  } else {
    response.cookies.set({
      name: indicatorName,
      value: encodeSlotsIndicator(remainingSlots),
      maxAge: SESSION_MAX_AGE_DAYS * 24 * 60 * 60,
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
  }

  // Pre-fix cleanup: if logging out of admin/resident slot 0 and a legacy
  // `__session` cookie is actually owned by that same panel, clear it too
  // without affecting any owner session.
  if (targetPanel !== 'owner' && targetSlot === 0) {
    const legacyCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (legacyCookie) {
      try {
        const legacyClaims = await adminAuth.verifySessionCookie(legacyCookie, false);
        const legacyRole: Role = legacyClaims.admin
          ? 'admin'
          : ((legacyClaims.role as Role) || 'owner');
        if (panelForRole(legacyRole) === targetPanel) {
          await clearActiveSession(legacyRole, legacyClaims.uid);
          await adminAuth.revokeRefreshTokens(legacyClaims.uid).catch(() => {});
          response.cookies.set({ name: SESSION_COOKIE_NAME, ...clear });
          response.cookies.set({ name: SESSION_ID_COOKIE_NAME, ...clear });
        }
      } catch {
        // Ignore malformed legacy cookie.
      }
    }
  }

  return response;
});

/** Staff sign-in gate with messages a warden can act on (no infra wording). */
async function assertStaffCanSignIn(uid: string, ownerId: string | undefined): Promise<void> {
  const [staffSnap, ownerSnap] = await Promise.all([
    adminDb.collection('staff').doc(uid).get(),
    ownerId ? adminDb.collection('owners').doc(ownerId).get() : Promise.resolve(null),
  ]);
  const staff = staffSnap.exists ? staffSnap.data() || {} : null;
  if (!staff || !ownerId || staff.ownerId !== ownerId || (staff.accountStatus && staff.accountStatus !== 'active')) {
    throw new AppError(403, 'Your staff access has been turned off. Please contact your PG owner.', 'STAFF_INACTIVE');
  }
  const owner = ownerSnap?.exists ? ownerSnap.data() || {} : null;
  if (!owner || (owner.accountStatus && owner.accountStatus !== 'active')) {
    throw new AppError(403, 'This PG’s account is not active right now. Please contact your PG owner.', 'PG_INACTIVE');
  }
  if ((owner.features as Record<string, boolean> | undefined)?.[PG_FEATURES.STAFF] === false) {
    throw new AppError(403, 'Staff access is turned off for this PG. Please contact your PG owner.', 'FEATURE_DISABLED');
  }
}
