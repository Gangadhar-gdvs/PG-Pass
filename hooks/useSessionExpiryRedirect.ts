'use client';

import { useEffect } from 'react';
import { addResponseInterceptor } from '@/lib/client/api';
import { currentClientPanel, getTabSlot } from '@/lib/client/tabSession';
import { getPanelAuth } from '@/lib/firebase';
import type { AuthPanel } from '@/lib/constants/limits';

/**
 * Global auth-failure handler for EVERY panel (owner / resident / admin).
 *
 * When any `/api/*` call returns 401, this decides between two outcomes — never
 * leaving the user stuck on a generic "retry" state:
 *
 *   1. RECOVERABLE — the browser still holds a Firebase client token for this
 *      panel (the server session cookie just expired / drifted out of sync).
 *      → reload ONCE so the server-gated layout + useAuth re-mint a fresh
 *        session cookie silently. The user stays where they were.
 *
 *   2. GONE — the token is superseded (logged in elsewhere) or there is no
 *      Firebase token left at all (fully signed out / cleared).
 *      → redirect to THIS panel's login page with a clear reason banner
 *        (`?kicked=1` = taken over elsewhere, `?expired=true` = session ended),
 *        so the user re-logs in instead of staring at an error card.
 *
 * Guards:
 *  - Only reacts to 401 (session). 403 is a real "no access" state handled inline.
 *  - Reloads AT MOST ONCE per tab; if the post-reload call still 401s, we fall
 *    through to the GONE path (redirect to login) instead of looping.
 *  - Skips when already on a login/auth page.
 */
const LOGIN_FOR_PANEL: Record<AuthPanel, string> = {
  owner: '/login',
  resident: '/resident/login',
  admin: '/admin',
};

export function useSessionExpiryRedirect(): void {
  useEffect(() => {
    const FLAG = 'pgp_session_expired_reload';
    const onLoginPage = () =>
      /\/login(\/|$|\?)|\/resident\/login|\/admin(\/|$|\?)/.test(
        window.location.pathname + window.location.search
      );

    // Is there still a usable Firebase client token for the active panel/slot?
    // If so, a reload can re-mint the server cookie; if not, the session is gone.
    const hasLiveToken = (panel: AuthPanel): boolean => {
      try {
        const slot = getTabSlot(panel) ?? 0;
        return !!getPanelAuth(panel, slot).currentUser;
      } catch {
        return false;
      }
    };

    const redirectToLogin = (panel: AuthPanel, reason: 'kicked' | 'expired') => {
      const base = LOGIN_FOR_PANEL[panel];
      const param = reason === 'kicked' ? 'kicked=1' : 'expired=true';
      const sep = base.includes('?') ? '&' : '?';
      // Intentional HARD navigation (not router.push): a full document load is
      // required to re-run the server-gated layout and flush stale client auth
      // state. Same pattern as useAuth's kicked-redirect.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `${base}${sep}${param}`;
    };

    const unregister = addResponseInterceptor(async (res) => {
      // A successful call means the session is valid again — clear the guard so a
      // later genuine expiry can reload once more.
      if (res.ok) {
        try {
          sessionStorage.removeItem(FLAG);
        } catch {
          /* ignore */
        }
        return;
      }
      if (res.status !== 401) return;
      if (onLoginPage()) return;

      const panel = currentClientPanel();

      // Read the server's reason code (best-effort; body may be empty/!json).
      let code: string | undefined;
      try {
        code = (await res.clone().json())?.code;
      } catch {
        /* no body / not json */
      }

      // GONE #1 — explicitly superseded (logged in on another device).
      if (code === 'SESSION_SUPERSEDED') {
        redirectToLogin(panel, 'kicked');
        return;
      }

      // GONE #2 — no Firebase token left to re-mint from → full re-login needed.
      if (!hasLiveToken(panel)) {
        redirectToLogin(panel, 'expired');
        return;
      }

      // RECOVERABLE — token present, cookie stale. Reload once to re-sync.
      let alreadyReloaded = false;
      try {
        alreadyReloaded = sessionStorage.getItem(FLAG) === '1';
        sessionStorage.setItem(FLAG, '1');
      } catch {
        /* storage blocked */
      }
      if (alreadyReloaded) {
        // Reload didn't fix it → treat as gone so we don't loop.
        redirectToLogin(panel, 'expired');
        return;
      }
      window.location.reload();
    });

    return unregister;
  }, []);
}
