import 'server-only';
import { adminDb } from '../firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import { MAX_LIST_LIMIT } from '@/lib/constants/limits';
import type { UserNotification, NotificationRole, NotificationType } from '@/types';

/**
 * In-app notification center. One `notifications/{id}` doc per recipient; every
 * query filters by `recipientUid` so histories are strictly isolated per user
 * (and therefore per role — owner/resident/admin never share a uid). Written by
 * the server only (firestore.rules denies all client access); clients read via
 * /api/notifications.
 *
 * This is SEPARATE from the legacy `owner_notifications`/`admin_notifications`
 * collections (notifications.service.ts), which are left untouched.
 */
export interface CreateNotificationInput {
  type: NotificationType;
  title: string;
  body: string;
  url?: string;
  ownerId?: string;
  metadata?: Record<string, unknown>;
}

export class UserNotificationsService {
  /**
   * Create a notification for a user. BEST-EFFORT: never throws — a notification
   * failure must never break the event flow that triggered it (same discipline
   * as pushService). Skips silently if recipientUid is missing.
   */
  async createForUser(
    recipientUid: string | null | undefined,
    role: NotificationRole,
    input: CreateNotificationInput
  ): Promise<void> {
    try {
      if (!recipientUid) return;
      const ref = adminDb.collection('notifications').doc();
      // Firestore rejects `undefined` fields — only include optionals when set.
      const doc: Record<string, unknown> = {
        id: ref.id,
        recipientUid,
        recipientRole: role,
        type: input.type,
        title: input.title.slice(0, 160),
        body: input.body.slice(0, 2000),
        read: false,
        readAt: null,
        createdAt: Timestamp.now(),
      };
      if (input.url !== undefined) doc.url = input.url;
      if (input.ownerId !== undefined) doc.ownerId = input.ownerId;
      if (input.metadata !== undefined) doc.metadata = input.metadata;
      await ref.set(doc);
    } catch {
      /* best-effort — swallow */
    }
  }

  /** A user's notifications, newest first. Filtered strictly by recipientUid. */
  async listForUser(
    uid: string,
    opts: { limit?: number; unreadOnly?: boolean } = {}
  ): Promise<UserNotification[]> {
    const safeLimit = Math.min(opts.limit ?? 50, MAX_LIST_LIMIT);
    try {
      const snap = await adminDb
        .collection('notifications')
        .where('recipientUid', '==', uid)
        .orderBy('createdAt', 'desc')
        .limit(safeLimit)
        .get();
      let items = snap.docs.map((d) => ({ ...d.data(), id: d.id } as UserNotification));
      if (opts.unreadOnly) items = items.filter((n) => !n.read);
      return items;
    } catch {
      // e.g. the composite index isn't deployed yet — degrade to empty rather
      // than 500-ing the whole notifications endpoint.
      return [];
    }
  }

  /** Count of unread notifications for a user (via aggregation query). */
  async unreadCount(uid: string): Promise<number> {
    try {
      const agg = await adminDb
        .collection('notifications')
        .where('recipientUid', '==', uid)
        .where('read', '==', false)
        .count()
        .get();
      return agg.data().count;
    } catch {
      return 0;
    }
  }

  /** Mark one notification read. Verifies ownership (recipientUid === uid). */
  async markRead(uid: string, id: string): Promise<void> {
    const ref = adminDb.collection('notifications').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return;
    if ((snap.data() as UserNotification).recipientUid !== uid) return; // not yours — no-op
    await ref.update({ read: true, readAt: Timestamp.now() });
  }

  /**
   * Mark ALL of a user's unread notifications read. Loops in batches of 500 until
   * none remain, so a user with >500 unread is fully cleared (not just the first
   * batch). Bounded by a safety cap to avoid an unbounded loop on pathological data.
   */
  async markAllRead(uid: string): Promise<void> {
    const now = Timestamp.now();
    for (let pass = 0; pass < 40; pass++) {
      const snap = await adminDb
        .collection('notifications')
        .where('recipientUid', '==', uid)
        .where('read', '==', false)
        .limit(500)
        .get();
      if (snap.empty) return;
      const batch = adminDb.batch();
      snap.docs.forEach((d) => batch.update(d.ref, { read: true, readAt: now }));
      await batch.commit();
      if (snap.size < 500) return; // last page
    }
  }
}

export const userNotificationsService = new UserNotificationsService();
