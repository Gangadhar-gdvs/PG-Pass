'use client';

import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { listenForegroundMessages, pushPermission } from '@/lib/client/push';

/**
 * Best-effort Periodic Background Sync registration (Android + installed PWA
 * only). Checks the `periodic-background-sync` permission and, if granted,
 * registers a daily `pgpass-update` tag so the browser can wake the SW to prep
 * updates while the app is closed. Unsupported everywhere else (all of iOS, most
 * desktop) — it just returns silently. NEVER throws.
 */
async function registerPeriodicSync(reg: ServiceWorkerRegistration): Promise<void> {
  try {
    const anyReg = reg as ServiceWorkerRegistration & {
      periodicSync?: { register: (tag: string, opts: { minInterval: number }) => Promise<void> };
    };
    if (!anyReg.periodicSync) return; // unsupported (iOS, most browsers)

    // Permission is only grantable for installed PWAs; query it first.
    const status = await (
      navigator as Navigator & { permissions: Permissions }
    ).permissions
      .query({ name: 'periodic-background-sync' as PermissionName })
      .catch(() => null);
    if (!status || status.state !== 'granted') return;

    await anyReg.periodicSync.register('pgpass-update', { minInterval: 24 * 60 * 60 * 1000 });
  } catch {
    /* unsupported / blocked — the foreground update path still works */
  }
}

/**
 * Registers the PWA service worker (public/sw.js) in production AND drives the
 * in-app "Update available" prompt:
 *
 *  - On a fresh deploy, the browser finds a new sw.js and installs it. While a
 *    controller already exists, the new worker sits in `waiting` — we detect
 *    that and show a toast with an "Update" button.
 *  - Tapping "Update" posts SKIP_WAITING to the waiting worker; when it takes
 *    control (`controllerchange`) we reload once so the user is on the new
 *    version immediately.
 *  - The very first install (no previous controller) reloads once silently so
 *    the service worker starts controlling the page without a manual refresh.
 *
 * Production-only so it never interferes with dev HMR. Renders nothing visible.
 */
export function ServiceWorkerRegistrar() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  const applyUpdate = useCallback(() => {
    if (!waiting) return;
    // Ask the waiting SW to activate; the controllerchange handler reloads.
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }, [waiting]);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;

    let reloading = false;
    // Whether this page was ALREADY controlled by a SW when we loaded. On the
    // very first install the page starts uncontrolled; `clients.claim()` then
    // fires controllerchange — we must NOT reload in that case (nothing changed
    // for the user, it would be a pointless flash). We only reload when an UPDATE
    // swaps the controller on a page that was already controlled.
    const hadController = !!navigator.serviceWorker.controller;
    const onControllerChange = () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');

        // A worker already waiting when we registered (e.g. updated in another tab).
        if (reg.waiting && navigator.serviceWorker.controller) {
          setWaiting(reg.waiting);
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              if (navigator.serviceWorker.controller) {
                // An existing controller means this is an UPDATE, not first install.
                setWaiting(installing);
              }
              // else: first install — controllerchange will fire and reload once.
            }
          });
        });

        // Periodically ask the browser to check for a new sw.js (covers
        // long-lived installed sessions where the user never hard-reloads).
        setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);

        // When the SW (woken by periodic background sync) asks us to re-check,
        // trigger an update check so the "Update available" toast can appear.
        navigator.serviceWorker.addEventListener('message', (e) => {
          if (e.data && e.data.type === 'CHECK_FOR_UPDATE') reg.update().catch(() => {});
        });

        // Register Periodic Background Sync — best-effort (Android + installed +
        // granted permission only). Lets the browser wake the SW to prep updates
        // while the app is CLOSED. Silently no-ops everywhere it's unsupported
        // (incl. all of iOS), so the foreground path stays the reliable one.
        void registerPeriodicSync(reg);
      } catch {
        /* registration failure is non-fatal — the app still works online */
      }
    };

    const onLoad = () => void register();
    if (document.readyState === 'complete') onLoad();
    else window.addEventListener('load', onLoad, { once: true });

    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      window.removeEventListener('load', onLoad);
    };
  }, []);

  // If the user has already granted push on this device, surface FOREGROUND FCM
  // messages as in-app toasts (the OS suppresses system notifications while the
  // page is focused). Guarded on 'granted' so we never initialise messaging for
  // anonymous visitors — only users who previously opted in. No-ops if unsupported.
  useEffect(() => {
    if (pushPermission() !== 'granted') return;
    let dispose: (() => void) | undefined;
    listenForegroundMessages().then((unsub) => {
      dispose = unsub;
    });
    return () => dispose?.();
  }, []);

  // Show the update toast when a new version is waiting.
  useEffect(() => {
    if (!waiting) return;
    const id = toast(
      (t) => (
        <span className="flex items-center gap-3">
          <span className="text-[13px] font-semibold">A new version of PGPass is ready.</span>
          <button
            type="button"
            onClick={() => {
              toast.dismiss(t.id);
              applyUpdate();
            }}
            className="shrink-0 inline-flex min-h-11 items-center rounded-full bg-brand px-4 text-[12.5px] font-bold text-white"
          >
            Update
          </button>
        </span>
      ),
      { duration: Infinity, id: 'pwa-update' }
    );
    return () => toast.dismiss(id);
  }, [waiting, applyUpdate]);

  return null;
}
