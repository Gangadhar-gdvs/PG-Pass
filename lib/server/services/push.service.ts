import 'server-only';
import { getMessaging } from 'firebase-admin/messaging';
import { adminDb } from '../firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import { hashSha256 } from '../security/tokens';

/**
 * Web-push (FCM) token storage + send. Tokens live in `push_tokens/{hash}` where
 * the doc id is a SHA-256 of the token (tokens can be long / contain unsafe
 * chars). Each doc records the owning uid so we can fan out to a user's devices
 * and prune dead tokens on send failure.
 */
/** Absolute HTTPS click link for FCM (`/billing` → `https://app.example/billing`), or undefined off HTTPS. */
export function clickLink(path: string | undefined): string | undefined {
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(base)) return undefined;
  const p = path && path.startsWith('/') && !path.startsWith('//') ? path : '/';
  return `${base}${p}`;
}

export class PushService {
  /** Store/refresh a device token for a user. Idempotent. */
  async saveToken(uid: string, token: string, platform?: string): Promise<void> {
    if (!token) return;
    const id = hashSha256(token);
    await adminDb.collection('push_tokens').doc(id).set(
      {
        uid,
        token,
        platform: platform || null,
        updatedAt: Timestamp.now(),
      },
      { merge: true }
    );
  }

  /**
   * Remove a specific device token (user disabled notifications on this device).
   * Scoped to `uid` so a caller can only delete their OWN token — deleting the
   * doc only if it belongs to them. A mismatch is a silent no-op.
   */
  async removeToken(uid: string, token: string): Promise<void> {
    if (!token) return;
    const ref = adminDb.collection('push_tokens').doc(hashSha256(token));
    try {
      const doc = await ref.get();
      if (doc.exists && doc.data()?.uid === uid) await ref.delete();
    } catch {
      /* best-effort */
    }
  }

  /** All active tokens for a user. */
  private async tokensForUser(uid: string): Promise<Array<{ id: string; token: string }>> {
    const snap = await adminDb.collection('push_tokens').where('uid', '==', uid).limit(20).get();
    return snap.docs.map((d) => ({ id: d.id, token: (d.data().token as string) || '' })).filter((t) => t.token);
  }

  /**
   * Send a notification to all of a user's devices. Silently no-ops if the user
   * has no tokens. Prunes tokens FCM reports as unregistered/invalid. Never
   * throws — notifications are best-effort and must not break the triggering flow.
   */
  async sendToUser(
    uid: string,
    payload: { title: string; body: string; url?: string; tag?: string }
  ): Promise<{ sent: number }> {
    try {
      const tokens = await this.tokensForUser(uid);
      if (tokens.length === 0) return { sent: 0 };

      const messaging = getMessaging();
      const res = await messaging.sendEachForMulticast({
        tokens: tokens.map((t) => t.token),
        notification: { title: payload.title, body: payload.body },
        data: {
          url: payload.url || '/',
          ...(payload.tag ? { tag: payload.tag } : {}),
        },
        webpush: {
          // FCM requires an absolute HTTPS click link; a relative one makes the
          // send fail. Without HTTPS (local dev) leave it out — the service
          // worker opens `data.url` on click instead.
          ...(clickLink(payload.url) ? { fcmOptions: { link: clickLink(payload.url) } } : {}),
          notification: { icon: '/icon-192.png', badge: '/icon-192.png' },
        },
      });

      // Prune tokens FCM says are gone.
      const dead: string[] = [];
      res.responses.forEach((r, i) => {
        const code = r.error?.code;
        if (
          // Only errors about the TOKEN itself. `invalid-argument` is about the
          // message (e.g. a bad link) — pruning on it deleted every device of
          // the user because of one malformed payload.
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          dead.push(tokens[i].id);
        }
      });
      if (dead.length) {
        const batch = adminDb.batch();
        dead.forEach((id) => batch.delete(adminDb.collection('push_tokens').doc(id)));
        await batch.commit().catch(() => {});
      }

      return { sent: res.successCount };
    } catch {
      return { sent: 0 };
    }
  }
}

export const pushService = new PushService();
