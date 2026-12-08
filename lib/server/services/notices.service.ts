import 'server-only';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { Notice, NoticeAudience } from '@/types';
import { MAX_LIST_LIMIT } from '@/lib/constants/limits';
import { recordEvent } from './systemLogs.service';
import { tenantsService } from './tenants.service';
import { staffService } from './staff.service';
import { residentsService } from './residents.service';
import { userNotificationsService } from './userNotifications.service';
import { residentEmailService } from './residentEmail.service';
import { pushService } from './push.service';
import { Timestamp } from 'firebase-admin/firestore';
import { runPool } from '../jobs/pool';
import { timeBudget } from '../jobs/jobRun';

const AUDIENCES: NoticeAudience[] = ['all', 'residents', 'staff'];

export class NoticesService {
  /** Owner (or permitted staff) publishes a notice. */
  async create(params: {
    ownerId: string;
    propertyId?: string;
    title: string;
    body: string;
    audience: string;
    roomNumber?: string;
    pinned?: boolean;
    expiresAt?: string | null; // ISO date; null = no expiry
    createdBy: string;
    createdByName?: string;
  }): Promise<Notice> {
    const title = params.title.trim().slice(0, 120);
    const body = params.body.trim().slice(0, 2000);
    if (title.length < 2) throw new AppError(400, 'Please enter a notice title');
    if (body.length < 2) throw new AppError(400, 'Please enter the notice message');
    const audience = (AUDIENCES as string[]).includes(params.audience)
      ? (params.audience as NoticeAudience)
      : 'all';

    const ref = adminDb.collection('notices').doc();
    const now = Timestamp.now();
    const expiresAt =
      params.expiresAt && !isNaN(Date.parse(params.expiresAt))
        ? Timestamp.fromDate(new Date(params.expiresAt))
        : null;

    const notice: Notice = {
      id: ref.id,
      ownerId: params.ownerId,
      propertyId: params.propertyId || params.ownerId,
      title,
      body,
      audience,
      roomNumber: params.roomNumber?.trim() || undefined,
      pinned: params.pinned || false,
      publishedAt: now,
      expiresAt,
      createdBy: params.createdBy,
      createdByName: params.createdByName,
      readBy: [],
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await ref.set(notice);
    await recordEvent({
      category: 'account',
      level: 'info',
      message: `Notice published: "${title}" (${audience}) by ${params.createdBy}`,
      ownerId: params.ownerId,
      targetId: ref.id,
    });
    await this.fanOutNotifications(notice);
    return notice;
  }

  /**
   * Best-effort delivery of a published notice to recipients' in-app notification
   * centers + phone push. Residents (room-scoped when the notice targets a room)
   * and/or staff based on audience. Never throws — a delivery failure must not
   * fail notice creation.
   */
  private async fanOutNotifications(notice: Notice): Promise<void> {
    // Bounded (scale audit S6): in-app + push first (cheap, what most residents
    // see), then email with whatever time is left, a few at a time so Gmail's
    // per-user rate limit and the 30 s function limit both hold. The notice is
    // already saved and listed on every resident's stay page either way.
    const hasTime = timeBudget(18_000);
    try {
      const targets: Array<{ uid: string; role: 'resident' | 'staff'; url?: string }> = [];
      let scoped: Awaited<ReturnType<typeof tenantsService.listAllActiveTenants>> = [];

      if (notice.audience === 'all' || notice.audience === 'residents') {
        const tenants = await tenantsService.listAllActiveTenants(notice.ownerId);
        // Only this notice's PG (an owner can run several properties), then
        // the room if the notice targets one.
        const noticeProperty = notice.propertyId || notice.ownerId;
        const inProperty = tenants.filter((t) => (t.propertyId || t.ownerId) === noticeProperty);
        scoped = notice.roomNumber ? inProperty.filter((t) => t.roomNumber === notice.roomNumber) : inProperty;

        const uids: Array<string | null> = new Array(scoped.length).fill(null);
        await runPool(
          scoped.map((t, i) => ({ t, i })),
          20,
          async ({ t, i }) => {
            uids[i] = (await residentsService.uidForTenant(t)) ?? null;
          },
          hasTime
        );
        // Each resident's notice opens THEIR stay (where notices are listed).
        uids.forEach((uid, i) => {
          if (uid) targets.push({ uid, role: 'resident', url: `/resident/tenancy/${scoped[i].id}` });
        });
      }

      if (notice.audience === 'all' || notice.audience === 'staff') {
        const staff = await staffService.listStaff(notice.ownerId);
        for (const s of staff) if (s.uid) targets.push({ uid: s.uid, role: 'staff' });
      }

      // De-dupe (a person could match twice) and cap the fan-out.
      const seen = new Set<string>();
      const unique = targets.filter((t) => (seen.has(t.uid) ? false : (seen.add(t.uid), true))).slice(0, 1000);

      const inApp = await runPool(
        unique,
        10,
        async (t) => {
          const url = t.role === 'staff' ? '/notices' : t.url ?? '/resident/home';
          await userNotificationsService.createForUser(t.uid, t.role, {
            type: 'notice',
            title: notice.title,
            body: notice.body,
            url,
            ownerId: notice.ownerId,
            metadata: { noticeId: notice.id },
          });
          await pushService.sendToUser(t.uid, { title: notice.title, body: notice.body, url, tag: `notice-${notice.id}` }).catch(() => {});
        },
        hasTime
      );

      // Email reaches residents who never installed the app. Best-effort.
      const pgName = scoped.length ? await this.ownerPgName(notice.ownerId) : '';
      const mail = await runPool(
        scoped.slice(0, 1000),
        5,
        (t) =>
          residentEmailService.notice({
            ownerId: notice.ownerId,
            tenantEmail: t.email,
            tenantPhone: t.phone,
            residentUid: t.residentUid,
            pgName,
            title: notice.title,
            body: notice.body,
          }),
        hasTime
      );

      if (inApp.started < unique.length || mail.started < Math.min(scoped.length, 1000)) {
        await recordEvent({
          category: 'comms',
          level: 'warn',
          message: `Notice "${notice.title}": delivered in-app to ${inApp.started}/${unique.length}, emailed ${mail.started}/${scoped.length} before the time limit — the rest see it on their stay page`,
          ownerId: notice.ownerId,
          targetId: notice.id,
        });
      }
    } catch {
      /* best-effort — never block notice creation */
    }
  }

  /** Owner's PG display name (for email subject/body). Falls back gracefully. */
  private async ownerPgName(ownerId: string): Promise<string> {
    try {
      const snap = await adminDb.collection('owners').doc(ownerId).get();
      return (snap.data()?.pgName as string)?.trim() || 'Your PG';
    } catch {
      return 'Your PG';
    }
  }

  /** Owner's own notices (active + optionally expired), newest first; one property when given. */
  async listForOwner(ownerId: string, limitCount = 50, propertyId?: string): Promise<Notice[]> {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);
    const snap = await adminDb
      .collection('notices')
      .where('ownerId', '==', ownerId)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs
      .map((d) => ({ ...d.data(), id: d.id } as Notice))
      .filter((n) => !n.deletedAt && (!propertyId || (n.propertyId || ownerId) === propertyId));
  }

  /**
   * Notices visible to a given viewer. `viewerAudience` is 'residents' or
   * 'staff'. Residents also see room-scoped notices only when the room matches.
   * Expired notices are filtered out.
   */
  async listForViewer(
    ownerId: string,
    viewerAudience: 'residents' | 'staff',
    opts: { roomNumber?: string; propertyId?: string } = {},
    limitCount = 50
  ): Promise<Notice[]> {
    const safeLimit = Math.min(limitCount, MAX_LIST_LIMIT);
    const snap = await adminDb
      .collection('notices')
      .where('ownerId', '==', ownerId)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    const nowMs = Date.now();
    return snap.docs
      .map((d) => ({ ...d.data(), id: d.id } as Notice))
      .filter((n) => {
        if (n.deletedAt) return false;
        if (n.audience !== 'all' && n.audience !== viewerAudience) return false;
        // Another property of the same owner → not this viewer's PG.
        if (opts.propertyId && (n.propertyId || ownerId) !== opts.propertyId) return false;
        // Room scope (residents only): a room-scoped notice is hidden unless it
        // matches the viewer's room.
        if (n.roomNumber && viewerAudience === 'residents' && n.roomNumber !== opts.roomNumber) return false;
        // Expiry
        const exp = (n.expiresAt as { toMillis?: () => number } | null)?.toMillis?.();
        if (exp && exp < nowMs) return false;
        return true;
      })
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)); // pinned first
  }

  /** Mark a notice read by a viewer (idempotent). */
  async markRead(noticeId: string, ownerId: string, viewerId: string): Promise<void> {
    const ref = adminDb.collection('notices').doc(noticeId);
    const snap = await ref.get();
    if (!snap.exists) return;
    const data = snap.data() as Notice;
    if (data.ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
    const readBy = new Set(data.readBy || []);
    if (readBy.has(viewerId)) return; // idempotent
    readBy.add(viewerId);
    await ref.update({ readBy: Array.from(readBy) });
  }

  /** Owner soft-deletes a notice. */
  async softDelete(noticeId: string, ownerId: string): Promise<void> {
    const ref = adminDb.collection('notices').doc(noticeId);
    const snap = await ref.get();
    if (!snap.exists) throw new AppError(404, 'Notice not found');
    if ((snap.data() as Notice).ownerId !== ownerId) throw new AppError(403, 'Unauthorized');
    await ref.update({ deletedAt: Timestamp.now(), updatedAt: Timestamp.now() });
  }
}

export const noticesService = new NoticesService();
