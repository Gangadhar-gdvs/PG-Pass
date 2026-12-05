'use client';

import { getApp } from 'firebase/app';
import { getMessaging, getToken, onMessage, isSupported, type Messaging } from 'firebase/messaging';
import { publicEnv } from '@/lib/env';
import { apiPost, apiDelete } from '@/lib/client/api';
import toast from 'react-hot-toast';

/**
 * Web push (FCM) client helper. Everything degrades gracefully: if push isn't
 * configured (no VAPID key) or the browser/OS doesn't support it (notably iOS
 * unless installed to the home screen), these functions no-op/return false so
 * the rest of the app is unaffected.
 */

const VAPID_KEY = publicEnv.NEXT_PUBLIC_FIREBASE_VAPID_KEY;

/** True when push is configured AND this browser can actually do web push. */
export async function pushSupported(): Promise<boolean> {
  if (!VAPID_KEY) return false;
  if (typeof window === 'undefined') return false;
  if (!('serviceWorker' in navigator) || !('Notification' in window) || !('PushManager' in window)) {
    return false;
  }
  try {
    return await isSupported();
  } catch {
    return false;
  }
}

/** Current notification permission, or 'unsupported'. */
export function pushPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

let messagingInstance: Messaging | null = null;
function messaging(): Messaging {
  if (!messagingInstance) messagingInstance = getMessaging(getApp());
  return messagingInstance;
}

/**
 * Register the FCM service worker (separate from the app SW) so FCM has a worker
 * to deliver background messages to. Returns the registration or null.
 *
 * CRITICAL: this uses a DISTINCT sub-scope, NOT '/'. The app SW (public/sw.js)
 * controls scope '/'; registering another script there would EVICT it (one
 * registration per scope). FCM's default push scope keeps the two workers
 * isolated — the app SW keeps controlling navigations/offline, this one only
 * handles background push. We pass this registration to getToken() explicitly.
 */
const FCM_SCOPE = '/firebase-cloud-messaging-push-scope';
async function fcmRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    return await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: FCM_SCOPE });
  } catch {
    return null;
  }
}

/**
 * Ask for notification permission, fetch the FCM token, and register it with the
 * server (associated with the signed-in user). Returns true on success. Safe to
 * call repeatedly (idempotent on the server). Surfaces a toast on failure.
 */
export async function enablePush(): Promise<boolean> {
  if (!(await pushSupported())) return false;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return false;

    const swReg = await fcmRegistration();
    const token = await getToken(messaging(), {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg || undefined,
    });
    if (!token) return false;

    await apiPost('/api/push/subscribe', { token, platform: navigator.userAgent.slice(0, 180) });
    return true;
  } catch {
    toast.error("Couldn't turn on notifications. Please try again.");
    return false;
  }
}

/** Remove this device's push token on the server (user turned notifications off). */
export async function disablePush(): Promise<void> {
  try {
    if (!(await pushSupported())) return;
    const swReg = await fcmRegistration();
    const token = await getToken(messaging(), {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg || undefined,
    }).catch(() => null);
    if (token) await apiDelete(`/api/push/subscribe?token=${encodeURIComponent(token)}`);
  } catch {
    /* best-effort */
  }
}

/**
 * Logout: stop this device receiving the signed-out account's pushes. The token
 * is detached from the account while the session is still valid (call BEFORE
 * ending the session). Time-boxed so a slow FCM call never delays logout.
 */
export async function detachPushOnLogout(): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  await Promise.race([disablePush(), new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
}

/**
 * Sign-in / app open: if this browser already allows notifications, (re)attach
 * its token to the account signed in NOW. Logout detaches it, so without this a
 * shared device would show "Notifications on" but deliver nothing. Never prompts
 * (only runs when permission is already granted) and never toasts.
 */
export async function resyncPush(): Promise<void> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (!(await pushSupported())) return;
    const swReg = await fcmRegistration();
    const token = await getToken(messaging(), {
      vapidKey: VAPID_KEY,
      serviceWorkerRegistration: swReg || undefined,
    }).catch(() => null);
    if (token) await apiPost('/api/push/subscribe', { token, platform: navigator.userAgent.slice(0, 180) });
  } catch {
    /* best-effort */
  }
}

/**
 * Show foreground FCM messages (app open) as an in-app toast, since the OS won't
 * show a system notification while the page is focused. Returns an unsubscribe fn.
 */
export async function listenForegroundMessages(): Promise<() => void> {
  if (!(await pushSupported())) return () => {};
  try {
    return onMessage(messaging(), (payload) => {
      const n = payload.notification;
      if (n?.title) toast(`${n.title}${n.body ? ` — ${n.body}` : ''}`);
    });
  } catch {
    return () => {};
  }
}
