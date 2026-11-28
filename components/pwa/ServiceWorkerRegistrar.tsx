'use client';

import { useEffect } from 'react';

/**
 * Registers the PWA service worker (public/sw.js) once, in production only.
 * Kept out of dev so it never interferes with HMR / fast refresh. Renders
 * nothing — it's a mount-once side effect.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onLoad = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* registration failure is non-fatal — the app still works online */
      });
    };
    // Register after load so it never competes with first paint.
    if (document.readyState === 'complete') onLoad();
    else window.addEventListener('load', onLoad, { once: true });
    return () => window.removeEventListener('load', onLoad);
  }, []);

  return null;
}
