import 'server-only';
import { adminDb } from '../firebase-admin';
import { SubscriptionRequest } from '@/types';
import { AppError } from '../api/withErrorHandler';
import { SUBSCRIPTION_REQUEST_STATUS, PLAN_TIER, PlanTier } from '@/lib/constants/status';
import { PLAN_LIMITS } from '@/lib/constants/limits';
import { emailService, subscriptionApprovedEmail } from './email.service';
import { userNotificationsService } from './userNotifications.service';
import { pushService } from './push.service';
import { Timestamp, type QueryDocumentSnapshot } from 'firebase-admin/firestore';

/** One upgrade request as the admin console shows it (explicit DTO, owner name + PG resolved). */
export interface AdminUpgradeRequest {
  id: string;
  ownerId: string;
  ownerName: string | null;
  pgName: string | null;
  requestedPlan: PlanTier;
  billingCycle: 'monthly' | 'yearly';
  amountPaise: number;
  utrReference: string;
  status: string;
  createdAt: string | null;
  reviewedAt: string | null;
  notes: string | null;
}

const isoOf = (v: unknown): string | null =>
  v && typeof (v as Timestamp).toDate === 'function' ? (v as Timestamp).toDate().toISOString() : null;

export interface SubmitUpgradeParams {
  ownerId: string;
  requestedPlan: PlanTier;
  billingCycle: 'monthly' | 'yearly';
  utrReference: string;
}

/**
 * Canonical plan pricing in paise — the server source of truth. The amount is
 * NEVER taken from the client; it is looked up here so an owner can't submit an
 * upgrade for ₹1. (Yearly = 2 months free.)
 */
const PLAN_PRICES_PAISE: Record<string, { monthly: number; yearly: number }> = {
  [PLAN_TIER.GROWTH]: { monthly: 99900, yearly: 999000 },
  [PLAN_TIER.PRO]: { monthly: 199900, yearly: 1999000 },
};

export class SubscriptionsService {
  async submitUpgrade(params: SubmitUpgradeParams): Promise<SubscriptionRequest> {
    const ownerDoc = await adminDb.collection('owners').doc(params.ownerId).get();
    if (!ownerDoc.exists) throw new AppError(404, 'Owner profile not found');

    // Compute the price server-side; reject plans with no defined price.
    const pricing = PLAN_PRICES_PAISE[params.requestedPlan];
    if (!pricing) throw new AppError(400, 'This plan cannot be purchased.');
    const amountPaise = pricing[params.billingCycle];

    const utr = params.utrReference.trim().toUpperCase();
    const [mine, sameUtr] = await Promise.all([
      adminDb.collection('subscription_requests').where('ownerId', '==', params.ownerId).limit(50).get(),
      adminDb.collection('subscription_requests').where('utrReference', '==', utr).limit(10).get(),
    ]);
    // One request at a time — the admin reviews it before another can be sent.
    if (mine.docs.some((d) => d.data().status === SUBSCRIPTION_REQUEST_STATUS.PENDING)) {
      throw new AppError(409, 'You already have an upgrade request waiting for approval.', 'UPGRADE_PENDING');
    }
    // One payment, one upgrade: a UTR already used (and not rejected) can't be reused.
    if (sameUtr.docs.some((d) => d.data().status !== SUBSCRIPTION_REQUEST_STATUS.REJECTED)) {
      throw new AppError(409, 'This UTR was already used for another upgrade request. Please check the reference.', 'UTR_ALREADY_USED');
    }

    const reqRef = adminDb.collection('subscription_requests').doc();
    const now = Timestamp.now();

    const requestDoc: SubscriptionRequest = {
      id: reqRef.id,
      ownerId: params.ownerId,
      requestedPlan: params.requestedPlan,
      billingCycle: params.billingCycle,
      amountPaise, // server-computed, not client-supplied
      utrReference: utr,
      status: SUBSCRIPTION_REQUEST_STATUS.PENDING,
      createdAt: now,
    };

    await reqRef.set(requestDoc);
    return requestDoc;
  }

  async approveUpgrade(reqId: string, adminUid: string): Promise<void> {
    const reqRef = adminDb.collection('subscription_requests').doc(reqId);
    const now = Timestamp.now();
    let ownerEmail: string | undefined;
    let approvedPlan: string | undefined;
    let approvedOwnerId: string | undefined;

    await adminDb.runTransaction(async (transaction) => {
      const reqDoc = await transaction.get(reqRef);
      if (!reqDoc.exists) throw new AppError(404, 'Subscription request not found');

      const reqData = reqDoc.data() as SubscriptionRequest;
      if (reqData.status !== SUBSCRIPTION_REQUEST_STATUS.PENDING) {
        throw new AppError(400, 'This request has already been reviewed');
      }

      const ownerRef = adminDb.collection('owners').doc(reqData.ownerId);
      const ownerDoc = await transaction.get(ownerRef);
      if (!ownerDoc.exists) throw new AppError(404, 'Owner profile not found');
      ownerEmail = ownerDoc.data()?.email;

      const targetPlan = reqData.requestedPlan;
      approvedPlan = targetPlan;
      approvedOwnerId = reqData.ownerId;
      const limits = PLAN_LIMITS[targetPlan] || PLAN_LIMITS.free;

      // Calculate expiration: 30 days for monthly, 365 days for yearly
      // A RENEWAL of the same plan extends from the current expiry when it is
      // still in the future — renewing early must not forfeit the paid days left.
      const days = reqData.billingCycle === 'yearly' ? 365 : 30;
      const currentExpiry = ownerDoc.data()?.subscriptionExpiresAt as Timestamp | undefined;
      const currentExpiryMs = currentExpiry?.toMillis?.() ?? 0;
      const sameplanRenewal = ownerDoc.data()?.plan === targetPlan && currentExpiryMs > Date.now();
      const expiresAt = new Date(sameplanRenewal ? currentExpiryMs : Date.now());
      expiresAt.setDate(expiresAt.getDate() + days);

      // 1. Upgrade owner limits
      transaction.update(ownerRef, {
        plan: targetPlan,
        maxBeds: limits.maxBeds,
        maxTenants: limits.maxBeds,
        maxPhotos: limits.maxPhotos,
        maxStaff: limits.maxStaff,
        subscriptionExpiresAt: Timestamp.fromDate(expiresAt),
        updatedAt: now,
      });

      // 2. Mark subscription request approved
      transaction.update(reqRef, {
        status: SUBSCRIPTION_REQUEST_STATUS.APPROVED,
        reviewedBy: adminUid,
        reviewedAt: now,
      });

      // 3. Write immutable audit log
      const auditRef = adminDb.collection('audit_logs').doc();
      transaction.set(auditRef, {
        actorUid: adminUid,
        actorRole: 'admin',
        action: 'approve_subscription_upgrade',
        targetType: 'subscription_request',
        targetId: reqId,
        ownerId: reqData.ownerId,
        newPlan: targetPlan,
        createdAt: now,
      });

      // 4. Owner-facing notification so the owner learns the upgrade landed
      //    without having to refresh and guess.
      const notifRef = adminDb.collection('owner_notifications').doc();
      transaction.set(notifRef, {
        id: notifRef.id,
        ownerId: reqData.ownerId,
        type: 'subscription',
        message: `Your ${targetPlan} plan upgrade has been approved. New limits are active.`,
        status: 'unread',
        createdAt: now,
      });
    });

    // Best-effort in-app notification + phone push to the owner (dual-write
    // alongside the legacy owner_notifications entry written in the transaction).
    if (approvedOwnerId && approvedPlan) {
      const title = 'Plan upgrade approved';
      const body = `Your ${approvedPlan} plan upgrade has been approved. New limits are active.`;
      await userNotificationsService.createForUser(approvedOwnerId, 'owner', {
        type: 'subscription',
        title,
        body,
        url: '/billing',
        ownerId: approvedOwnerId,
      });
      await pushService
        .sendToUser(approvedOwnerId, { title, body, url: '/billing' })
        .catch(() => {});
    }

    // Best-effort owner email (no-op unless email provider is configured and the
    // owner has an email on file). Never blocks the approval.
    if (ownerEmail && approvedPlan) {
      const { subject, html } = subscriptionApprovedEmail({ plan: approvedPlan });
      await emailService.send({ to: ownerEmail, subject, html });
    }
  }

  /**
   * Latest upgrade requests for the admin console, newest first, each with the
   * owner's name and PG name (one batched read for all owners — no per-row reads).
   */
  async listForAdmin(limit = 50): Promise<AdminUpgradeRequest[]> {
    const snap = await adminDb.collection('subscription_requests').orderBy('createdAt', 'desc').limit(limit).get();
    const ownerIds = Array.from(
      new Set(snap.docs.map((d) => d.data().ownerId).filter((id): id is string => typeof id === 'string' && !!id && !id.includes('/')))
    );
    const owners = ownerIds.length ? await adminDb.getAll(...ownerIds.map((id) => adminDb.collection('owners').doc(id))) : [];
    const byId = new Map(owners.map((o) => [o.id, o.exists ? o.data() || {} : null]));
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

    return snap.docs.map((d) => {
      const r = d.data();
      const owner = byId.get(r.ownerId) ?? null;
      return {
        id: d.id,
        ownerId: typeof r.ownerId === 'string' ? r.ownerId : '',
        ownerName: owner ? text(owner.name) : null,
        pgName: owner ? text(owner.pgName) : null,
        requestedPlan: r.requestedPlan,
        billingCycle: r.billingCycle === 'yearly' ? 'yearly' : 'monthly',
        amountPaise: typeof r.amountPaise === 'number' ? r.amountPaise : 0,
        utrReference: typeof r.utrReference === 'string' ? r.utrReference : '',
        status: typeof r.status === 'string' ? r.status : 'pending',
        createdAt: isoOf(r.createdAt),
        reviewedAt: isoOf(r.reviewedAt),
        notes: typeof r.notes === 'string' ? r.notes : null,
      };
    });
  }

  /**
   * Admin rejects a request (wrong/unverifiable UTR, amount mismatch…). The
   * owner is told why and can submit a corrected request; the plan is unchanged.
   */
  async rejectUpgrade(reqId: string, adminUid: string, reason: string): Promise<void> {
    const note = (reason || '').trim().slice(0, 300);
    if (note.length < 5) throw new AppError(400, 'Please give the owner a short reason (at least 5 characters).');
    const reqRef = adminDb.collection('subscription_requests').doc(reqId);
    const now = Timestamp.now();
    let ownerId = '';
    await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(reqRef);
      if (!snap.exists) throw new AppError(404, 'Subscription request not found');
      const r = snap.data() as SubscriptionRequest;
      if (r.status !== SUBSCRIPTION_REQUEST_STATUS.PENDING) {
        throw new AppError(400, 'This request has already been reviewed');
      }
      ownerId = r.ownerId;
      tx.update(reqRef, { status: SUBSCRIPTION_REQUEST_STATUS.REJECTED, reviewedBy: adminUid, reviewedAt: now, notes: note });
      tx.set(adminDb.collection('audit_logs').doc(), {
        actorUid: adminUid,
        actorRole: 'admin',
        action: 'reject_subscription_upgrade',
        targetType: 'subscription_request',
        targetId: reqId,
        ownerId: r.ownerId,
        reason: note,
        createdAt: now,
      });
    });
    await userNotificationsService.createForUser(ownerId, 'owner', {
      type: 'subscription',
      title: 'Upgrade request not approved',
      body: `${note} — check the UPI reference and submit the request again.`,
      url: '/billing',
      ownerId,
    });
  }

  /** The owner's most recent upgrade request (for the Subscription page status). */
  async latestForOwner(ownerId: string): Promise<{
    id: string;
    requestedPlan: string;
    billingCycle: 'monthly' | 'yearly';
    amountPaise: number;
    utrReference: string;
    status: string;
    notes: string | null;
    createdAt: string | null;
    reviewedAt: string | null;
  } | null> {
    const snap = await adminDb.collection('subscription_requests').where('ownerId', '==', ownerId).limit(50).get();
    const latest = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionRequest, 'id'>) }))
      .sort((a, b) => (isoOf(b.createdAt) || '').localeCompare(isoOf(a.createdAt) || ''))[0];
    if (!latest) return null;
    return {
      id: latest.id,
      requestedPlan: latest.requestedPlan,
      billingCycle: latest.billingCycle === 'yearly' ? 'yearly' : 'monthly',
      amountPaise: latest.amountPaise || 0,
      utrReference: latest.utrReference || '',
      status: latest.status,
      notes: typeof latest.notes === 'string' ? latest.notes : null,
      createdAt: isoOf(latest.createdAt),
      reviewedAt: isoOf(latest.reviewedAt),
    };
  }

  /**
   * Daily plan-expiry run (called by the nightly cron). Decision (5 Dec 2026):
   *   - in-app reminder 7 days and 1 day before a paid plan ends,
   *   - when it ends: a reminder + 7 days' grace with the paid limits,
   *   - after the grace: the account moves to Free limits. Nothing is deleted —
   *     beds / staff / photos above the Free limits stay, but new ones can't be
   *     added until the owner renews (quotas read the owner's stored limits).
   * Each reminder is sent once per plan end date (`planReminders.<kind>` holds
   * the end date it was sent for), so re-running the job never repeats them and
   * a renewal (new end date) re-arms them.
   */
  async runExpiryJob(nowMs: number = Date.now()): Promise<{ reminded: number; downgraded: number }> {
    const DAY = 86_400_000;
    let reminded = 0;
    let downgraded = 0;
    // Only plans that end within 7 days or are already in their grace period
    // need anything (scale audit S4: this used to read up to 1000 paid owners —
    // every night — and silently skipped the rest). Paged by end date.
    const horizon = Timestamp.fromMillis(nowMs + 7 * DAY);
    const PAGE = 200;
    const base = adminDb
      .collection('owners')
      .where('plan', 'in', [PLAN_TIER.GROWTH, PLAN_TIER.PRO])
      .where('subscriptionExpiresAt', '<=', horizon)
      .orderBy('subscriptionExpiresAt')
      .limit(PAGE);
    const docs: QueryDocumentSnapshot[] = [];
    for (let cursor: QueryDocumentSnapshot | undefined; ; ) {
      const page = await (cursor ? base.startAfter(cursor) : base).get();
      docs.push(...page.docs);
      if (page.size < PAGE) break;
      cursor = page.docs[page.docs.length - 1];
    }

    for (const doc of docs) {
      const o = doc.data();
      const ends = (o.subscriptionExpiresAt as Timestamp | undefined)?.toMillis?.();
      if (!ends) continue; // paid without an end date (manual / legacy) — leave it
      const endIso = new Date(ends).toISOString();
      const sent = (o.planReminders as Record<string, string> | undefined) || {};
      const label = o.plan === PLAN_TIER.PRO ? 'Pro' : 'Growth';
      const endDate = new Date(ends).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' });
      const graceEnds = ends + 7 * DAY;
      const graceDate = new Date(graceEnds).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' });

      const remind = async (kind: 'd7' | 'd1' | 'ended', title: string, body: string) => {
        if (sent[kind] === endIso) return;
        await userNotificationsService.createForUser(doc.id, 'owner', { type: 'subscription', title, body, url: '/billing', ownerId: doc.id });
        await doc.ref.set({ planReminders: { [kind]: endIso } }, { merge: true });
        reminded++;
      };

      if (nowMs >= graceEnds) {
        const free = PLAN_LIMITS.free;
        await doc.ref.update({
          plan: PLAN_TIER.FREE,
          maxBeds: free.maxBeds,
          maxTenants: free.maxBeds,
          maxPhotos: free.maxPhotos,
          maxStaff: free.maxStaff,
          previousPlan: o.plan,
          downgradedAt: Timestamp.fromMillis(nowMs),
          updatedAt: Timestamp.fromMillis(nowMs),
        });
        await adminDb.collection('audit_logs').add({
          actorUid: 'system',
          actorRole: 'cron',
          action: 'plan_expired_downgrade',
          targetType: 'owner',
          targetId: doc.id,
          ownerId: doc.id,
          previousPlan: o.plan,
          createdAt: Timestamp.fromMillis(nowMs),
        });
        await userNotificationsService.createForUser(doc.id, 'owner', {
          type: 'subscription',
          title: 'Your account is now on the Free plan',
          body: `Your ${label} plan ended on ${endDate}. Everything you added is kept, but you can't add more beds, staff or photos beyond the Free limits until you renew.`,
          url: '/billing',
          ownerId: doc.id,
        });
        downgraded++;
      } else if (nowMs >= ends) {
        await remind('ended', `Your ${label} plan has ended`, `Renew by ${graceDate} to keep your ${label} limits. After that your account moves to the Free plan (nothing is deleted).`);
      } else if (ends - nowMs <= DAY) {
        await remind('d1', `Your ${label} plan ends tomorrow`, `It ends on ${endDate}. Renew from Subscription to keep your limits.`);
      } else if (ends - nowMs <= 7 * DAY) {
        await remind('d7', `Your ${label} plan ends on ${endDate}`, 'Renew from Subscription to keep your limits without a break.');
      }
    }
    return { reminded, downgraded };
  }
}

export const subscriptionsService = new SubscriptionsService();
