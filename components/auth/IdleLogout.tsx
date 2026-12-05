'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { getPanelAuth, clearPanelFirestoreCache } from '@/lib/firebase';
import { clearLocalData } from '@/lib/client/localData';
import { clearTabSlot, getTabSlot } from '@/lib/client/tabSession';
import {
  IDLE_TIMEOUT_MINUTES,
  IDLE_WARNING_SECONDS,
  PanelSlot,
  panelForRole,
} from '@/lib/constants/limits';
import { Icon3D } from '@/components/brand/Icon3D';

/**
 * Idle auto-logout. After `IDLE_TIMEOUT_MINUTES[role]` of no user activity, the
 * session is ended for safety (privileged roles time out sooner). A warning with
 * a "Stay signed in" button appears `IDLE_WARNING_SECONDS` before logout so the
 * user doesn't lose work. On logout: ONLY this panel + slot's server session,
 * Firebase Auth, and local cache are cleared.
 *
 * Activity = pointer/keyboard/scroll/touch. The last-activity time is SHARED
 * across tabs of the same panel + slot (localStorage), so:
 *  - an idle background tab never logs out the tab the user is working in — its
 *    timer re-checks the shared timestamp and re-arms for the remainder;
 *  - after the phone sleeps (mobile freezes timers), becoming visible again does
 *    NOT grant a fresh timeout: if the shared idle time already exceeded the
 *    limit the user is logged out at once, otherwise only the remainder counts.
 */
const ACTIVITY_WRITE_THROTTLE_MS = 5_000;

function activityKey(panel: string, slot: PanelSlot): string {
  return `pgpass_last_activity_${panel}_${slot}`;
}

function readSharedActivity(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null; // storage blocked — fall back to this tab's own clock
  }
}

function writeSharedActivity(key: string, at: number): void {
  try {
    localStorage.setItem(key, String(at));
  } catch {
    /* storage blocked — this tab still tracks activity in memory */
  }
}
export function IdleLogout({
  role,
  redirectTo,
  slot,
  ownerId,
}: {
  role: string;
  redirectTo: string;
  slot?: PanelSlot;
  ownerId?: string;
}) {
  const timeoutMs = (IDLE_TIMEOUT_MINUTES[role] ?? 30) * 60_000;
  const warnMs = IDLE_WARNING_SECONDS * 1000;

  const [warning, setWarning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(IDLE_WARNING_SECONDS);
  const warnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdown = useRef<ReturnType<typeof setInterval> | null>(null);
  const loggingOut = useRef(false);

  const panel = panelForRole(role);
  const storageKey = activityKey(panel, slot ?? getTabSlot(panel) ?? 0);
  // This tab's own last activity (fallback when storage is unavailable) and the
  // last time we wrote the shared value (scroll/pointer fire constantly).
  const localActivityAt = useRef(0);
  const lastWriteAt = useRef(0);

  const doLogout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    const activeSlot: PanelSlot = slot ?? getTabSlot(panel) ?? 0;
    try {
      // Detach this device's push token while the session is still valid.
      if (panel !== 'admin') await import('@/lib/client/push').then((m) => m.detachPushOnLogout()).catch(() => {});
      await fetch(`/api/auth/session?panel=${panel}&slot=${activeSlot}`, {
        method: 'DELETE',
        headers: {
          'X-PGPass-Panel': panel,
          'X-PGPass-Slot': String(activeSlot),
        },
      }).catch(() => {});
      await signOut(getPanelAuth(panel, activeSlot)).catch(() => {});
    } finally {
      clearLocalData(panel, { slot: activeSlot, ownerId });
      // Also drop this account's on-disk Firestore cache (best-effort, time-boxed).
      await clearPanelFirestoreCache(panel, activeSlot);
      clearTabSlot(panel);
      if (typeof window !== 'undefined') {
        window.location.href = new URL(`${redirectTo}?idle=1`, window.location.origin).href;
      }
    }
  }, [panel, slot, ownerId, redirectTo]);

  const clearTimers = () => {
    if (warnTimer.current) clearTimeout(warnTimer.current);
    if (logoutTimer.current) clearTimeout(logoutTimer.current);
    if (countdown.current) clearInterval(countdown.current);
  };

  // Live mirror of `warning` so the (mount-once) activity listener reads the
  // current value WITHOUT being a hook dependency — the previous version put
  // the activity callback in the effect deps, so the effect re-ran the instant
  // the warning appeared and immediately re-armed/cancelled it (auto-logout
  // never actually fired). Refs keep the effect stable for the component's life.
  const warningRef = useRef(false);
  // Write the ref AFTER commit (not during render) to satisfy the refs-purity
  // rule; the activity listener reads it asynchronously so one frame's lag is fine.
  useEffect(() => {
    warningRef.current = warning;
  }, [warning]);

  // Latest armTimers, so timers can re-arm themselves and the mount-once effect
  // never needs it as a dependency. Assigned after commit (see effect below).
  const armRef = useRef<(remainingMs?: number) => void>(() => {});

  /** Most recent activity in ANY tab of this panel + slot. */
  const lastActivity = useCallback((): number => {
    const shared = readSharedActivity(storageKey);
    return Math.max(shared ?? 0, localActivityAt.current);
  }, [storageKey]);

  const markActivity = useCallback(() => {
    const now = Date.now();
    localActivityAt.current = now;
    if (now - lastWriteAt.current >= ACTIVITY_WRITE_THROTTLE_MS) {
      lastWriteAt.current = now;
      writeSharedActivity(storageKey, now);
    }
  }, [storageKey]);

  // Schedule warning + logout for `remainingMs` from now. Both timers re-check
  // the shared timestamp when they fire: if another tab saw activity meanwhile,
  // they quietly re-arm for what's left instead of warning / logging out.
  const armTimers = useCallback(
    (remainingMs: number = timeoutMs) => {
      clearTimers();
      setWarning(false);
      const remainingFromShared = () => timeoutMs - (Date.now() - lastActivity());
      // Warning fires first…
      warnTimer.current = setTimeout(() => {
        const left = remainingFromShared();
        if (left > warnMs + 1000) {
          armRef.current(left);
          return;
        }
        setWarning(true);
        setSecondsLeft(Math.max(0, Math.round(Math.min(left, warnMs) / 1000)));
        countdown.current = setInterval(() => {
          setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
        }, 1000);
      }, Math.max(0, remainingMs - warnMs));
      // …then the actual logout.
      logoutTimer.current = setTimeout(() => {
        const left = remainingFromShared();
        if (left > 1000) {
          armRef.current(left);
          return;
        }
        void doLogout();
      }, Math.max(0, remainingMs));
    },
    [timeoutMs, warnMs, doLogout, lastActivity]
  );

  const doLogoutRef = useRef(doLogout);
  useEffect(() => {
    doLogoutRef.current = doLogout;
  }, [doLogout]);
  // Keep the ref current AFTER commit (not during render) per the refs-purity
  // rule; the mount-once effect below calls armRef.current() asynchronously.
  useEffect(() => {
    armRef.current = armTimers;
  }, [armTimers]);

  const markRef = useRef(markActivity);
  const lastActivityRef = useRef(lastActivity);
  const timeoutRef = useRef(timeoutMs);
  useEffect(() => {
    markRef.current = markActivity;
    lastActivityRef.current = lastActivity;
    timeoutRef.current = timeoutMs;
  }, [markActivity, lastActivity, timeoutMs]);

  useEffect(() => {
    // Opening the app counts as activity.
    markRef.current();
    armRef.current();
    // Ignore activity while the warning is shown — the user must explicitly
    // click "Stay signed in"; an accidental touch must not extend the session.
    const onActivity = () => {
      if (warningRef.current) return;
      markRef.current();
      armRef.current();
    };
    const events: (keyof WindowEventMap)[] = [
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
    ];
    events.forEach((e) => window.addEventListener(e, onActivity, { passive: true }));
    // Returning to the tab / waking the phone is NOT activity: judge by the
    // shared idle time so a sleeping phone can't reset the clock.
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const limit = timeoutRef.current;
      const idleFor = Date.now() - lastActivityRef.current();
      if (idleFor >= limit) {
        void doLogoutRef.current();
        return;
      }
      if (!warningRef.current) armRef.current(limit - idleFor);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimers();
      events.forEach((e) => window.removeEventListener(e, onActivity));
      document.removeEventListener('visibilitychange', onVisible);
    };
    // Mount-once: timers + listeners live for the component's lifetime; the
    // latest warning/armTimers are read via refs, so no deps are needed.
  }, []);

  const stay = () => {
    setWarning(false);
    markActivity();
    armTimers();
  };

  if (!warning) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-3 sm:p-4" role="alertdialog" aria-modal="true" aria-labelledby="idle-title">
      <div className="fixed inset-0 bg-[#1A1458]/40 backdrop-blur-[3px] animate-fade" aria-hidden="true" />
      <div className="relative w-full max-w-sm max-h-[calc(100dvh-1.5rem)] overflow-y-auto overflow-x-hidden rounded-[28px] border border-white bg-[linear-gradient(180deg,#FFFFFF_0%,#F5F0FF_100%)] p-6 text-center shadow-[0_30px_70px_-24px_rgba(40,20,120,0.55)] animate-pop">
        <div aria-hidden className="pointer-events-none absolute -top-14 -right-12 h-40 w-40 rounded-full bg-[#D9C6FF]/50 blur-3xl" />
        <div className="relative mx-auto grid h-24 w-24 place-items-center">
          <Icon3D name="clock" size={44} className="absolute -top-1 -right-1 opacity-90" />
          <span className="grid h-20 w-20 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-[var(--shadow-brand)]">
            <span className="text-[26px] font-extrabold font-mono-numbers leading-none">{secondsLeft}s</span>
          </span>
        </div>
        <h2 id="idle-title" className="relative mt-3 text-lg font-extrabold text-ink tracking-[-0.015em]">Still there?</h2>
        <p className="relative mt-1.5 text-sm text-ink-2/80 leading-relaxed">
          You&apos;ll be signed out shortly for your security. Your data stays safe.
        </p>
        <div className="relative mt-6 grid grid-cols-[1fr_auto] gap-2.5">
          <button onClick={stay} className="btn-pill w-full">
            Stay signed in
          </button>
          <button onClick={doLogout} className="btn-soft">
            Log out
          </button>
        </div>
      </div>
    </div>
  );
}
