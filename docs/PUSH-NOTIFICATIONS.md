# Push Notifications (FCM Web Push)

Mobile/desktop **system** push notifications (not in-app), delivered via Firebase
Cloud Messaging. **Free** — no billing account required. Fully optional: with the
two env vars blank, push is disabled and the rest of the app is unaffected.

## One-time Firebase console setup

1. **Messaging Sender ID** — Firebase console → ⚙ Project settings → **General** →
   "Messaging Sender ID" (a numeric value). Put it in
   `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`.

2. **VAPID key (Web Push certificate)** — Firebase console → ⚙ Project settings →
   **Cloud Messaging** → "Web Push certificates" → **Generate key pair** → copy
   the key string. Put it in `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.

3. Redeploy. The "Push notifications" toggle appears in Owner → Settings on
   supported browsers once both vars are set.

No server credentials are needed beyond the existing `firebase-admin` service
account — sends go through the Admin SDK (`firebase-admin/messaging`).

## How it works

- **Opt-in** — `components/pwa/NotificationToggle.tsx` (in Owner → Settings).
  Hides itself where push is unsupported (notably iOS Safari *unless* the PWA is
  installed to the home screen — iOS 16.4+).
- **Client helper** — `lib/client/push.ts`: `enablePush` requests permission,
  gets the FCM token, and POSTs it to `/api/push/subscribe`. `disablePush`
  removes it. Foreground messages surface as in-app toasts
  (`listenForegroundMessages`, wired in `ServiceWorkerRegistrar`, only when
  permission is already granted).
- **Service workers** — the app SW (`public/sw.js`) controls scope `/`; the FCM
  SW (`app/firebase-messaging-sw.js/route.ts`, served dynamically so it can carry
  the public Firebase config) is registered at a **distinct sub-scope**
  (`/firebase-cloud-messaging-push-scope`) so the two never evict each other.
- **Token storage** — `push_tokens/{sha256(token)}` holds `{ uid, token,
  platform, updatedAt }`. Server-only (`firestore.rules` denies all client
  access); excluded from backups (device-specific, self-healing). Written via
  `lib/server/services/push.service.ts`.
- **Sending** — `pushService.sendToUser(uid, { title, body, url, tag })`:
  multicasts to all the user's devices, prunes tokens FCM reports as dead, and
  **never throws** (best-effort — a push failure never breaks the triggering flow).

## Triggers wired so far

- **Rent marked paid** → resident gets "Rent payment confirmed" (fires from
  `rentService.confirmRent` and from `recordPartialPayment` once fully paid).

To add more, resolve the target uid and call `pushService.sendToUser(...)` in a
`try/catch` after the state change commits. For residents, use
`residentsService.uidForPhone(phone)` to map a tenant phone → auth uid.
