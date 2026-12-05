'use client';
import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { getPanelAuth, clearPanelFirestoreCache } from '@/lib/firebase';
import { clearLocalData } from '@/lib/client/localData';
import {
  clearTabSlot,
  getTabSlot,
  installPanelFetchInterceptor,
  setTabSlot,
  withSlotParam,
} from '@/lib/client/tabSession';
import type { AuthPanel, PanelSlot } from '@/lib/constants/limits';

export interface AppUser {
  uid: string;
  phoneNumber?: string | null;
  displayName?: string | null;
  email?: string | null;
}

const KICKED_REDIRECT: Record<AuthPanel, string> = {
  owner: '/login?kicked=1',
  resident: '/resident/login?kicked=1',
  admin: '/admin?kicked=1',
};

export type UseAuthOptions = AuthPanel | { panel?: AuthPanel; slot?: PanelSlot };

export function useAuth(options: UseAuthOptions = 'owner') {
  const panel: AuthPanel = typeof options === 'string' ? options : options.panel ?? 'owner';
  const explicitSlot: PanelSlot | undefined =
    typeof options === 'string' ? undefined : options.slot;

  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    installPanelFetchInterceptor();
    const activeSlot: PanelSlot = explicitSlot ?? getTabSlot(panel) ?? 0;
    setTabSlot(panel, activeSlot);
    const panelAuth = getPanelAuth(panel, activeSlot);

    try {
      const unsub = onAuthStateChanged(panelAuth, async (firebaseUser) => {
        if (firebaseUser) {
          setUser({
            uid: firebaseUser.uid,
            phoneNumber: firebaseUser.phoneNumber,
            displayName: firebaseUser.displayName,
            email: firebaseUser.email,
          });

          // Proactively keep the server session cookie fresh for API routes.
          // Scoped strictly to (panel, activeSlot, uid) so concurrent accounts
          // in other tabs/slots of the same panel stay independent.
          try {
            const REFRESH_INTERVAL_MS = 5 * 60_000;
            const lastKey = `pgp_last_session_refresh_${panel}_${activeSlot}_${firebaseUser.uid}`;
            const last = Number(sessionStorage.getItem(lastKey) || 0);
            if (Date.now() - last < REFRESH_INTERVAL_MS) {
              setLoading(false);
              return;
            }

            const idToken = await firebaseUser.getIdToken();
            const res = await fetch('/api/auth/session', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-PGPass-Panel': panel,
                'X-PGPass-Slot': String(activeSlot),
              },
              body: JSON.stringify({ idToken, mode: 'refresh', slot: activeSlot }),
            });
            if (res.status === 409) {
              const data = await res.json().catch(() => ({}));
              if (data.code === 'SESSION_SUPERSEDED') {
                await signOut(panelAuth).catch(() => {});
                clearLocalData(panel, { slot: activeSlot, ownerId: firebaseUser.uid });
                clearTabSlot(panel);
                setUser(null);
                setLoading(false);
                if (typeof window !== 'undefined') {
                  window.location.href = new URL(
                    withSlotParam(KICKED_REDIRECT[panel], null),
                    window.location.origin
                  ).href;
                }
                return;
              }
            }
            sessionStorage.setItem(lastKey, String(Date.now()));
          } catch {
            // Ignore background sync errors (timestamp intentionally NOT written).
          }
        } else {
          setUser(null);
        }
        setLoading(false);
      });
      return () => unsub();
    } catch {
      queueMicrotask(() => setLoading(false));
    }
  }, [panel, explicitSlot]);

  const logout = async () => {
    const activeSlot: PanelSlot = explicitSlot ?? getTabSlot(panel) ?? 0;
    const panelAuth = getPanelAuth(panel, activeSlot);
    const uid = user?.uid ?? panelAuth.currentUser?.uid;
    // Stop this device getting the signed-out account's pushes (while the
    // session is still valid). Lazy: the push module pulls in FCM.
    if (panel !== 'admin') await import('@/lib/client/push').then((m) => m.detachPushOnLogout()).catch(() => {});
    try {
      await fetch(`/api/auth/session?panel=${panel}&slot=${activeSlot}`, {
        method: 'DELETE',
        headers: {
          'X-PGPass-Panel': panel,
          'X-PGPass-Slot': String(activeSlot),
        },
      }).catch(() => {});
    } catch {}
    try {
      await signOut(panelAuth);
    } catch (e) {
      console.error('Logout error:', e);
    }
    // Wipe only this account/slot's client storage so other signed-in accounts stay intact.
    clearLocalData(panel, { slot: activeSlot, ownerId: uid });
    // …including its on-disk Firestore cache (best-effort, time-boxed).
    await clearPanelFirestoreCache(panel, activeSlot);
    clearTabSlot(panel);
    setUser(null);
  };

  return { user, loading, logout };
}
