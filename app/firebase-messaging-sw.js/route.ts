import { NextResponse } from 'next/server';
import { publicEnv } from '@/lib/env';

/**
 * The Firebase Cloud Messaging service worker, served dynamically so the public
 * Firebase config can be injected (a static SW file can't read env vars). FCM
 * requires this file to live at the ORIGIN ROOT (`/firebase-messaging-sw.js`) —
 * that's why it's its own route, separate from the app SW (`/sw.js`).
 *
 * Handles BACKGROUND push messages (app closed / backgrounded) by showing a
 * system notification; foreground messages are handled in-app by the client.
 */
export const dynamic = 'force-static';

export function GET() {
  const cfg = {
    apiKey: publicEnv.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: publicEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: publicEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    messagingSenderId: publicEnv.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: publicEnv.NEXT_PUBLIC_FIREBASE_APP_ID,
  };

  const body = `/* Firebase Cloud Messaging SW — auto-generated, do not edit. */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

firebase.initializeApp(${JSON.stringify(cfg)});

try {
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage(function (payload) {
    var n = (payload && payload.notification) || {};
    var data = (payload && payload.data) || {};
    self.registration.showNotification(n.title || 'PGPass', {
      body: n.body || '',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.tag || undefined,
      data: { url: data.url || '/' },
    });
  });
} catch (e) {
  /* messaging unavailable in this context — ignore */
}

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].url.indexOf(url) !== -1 && 'focus' in list[i]) return list[i].focus();
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});
`;

  return new NextResponse(body, {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Service-Worker-Allowed': '/',
    },
  });
}
