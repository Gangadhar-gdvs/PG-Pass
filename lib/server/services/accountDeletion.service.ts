import 'server-only';
import { adminAuth, adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { Timestamp } from 'firebase-admin/firestore';
import { clearActiveSession } from '../auth/sessionRegistry';
import { recordEvent } from './systemLogs.service';
import { notificationsService } from './notifications.service';
import { userNotificationsService } from './userNotifications.service';

/**
 * Self-serve account deletion (DPDP, roadmap 8 Dec 2026). SOFT, like everything
 * else in PGPass (owner's rule: no hard deletes):
 *
 * Resident "Delete my account":
 *  - the account is turned off at once: Firebase Auth user DISABLED (not
 *    deleted), refresh tokens revoked, every signed-in device signed out;
 *  - `residents/{uid}` gets `deletedAt` + `restoreUntil` (30 days): support can
 *    restore it in that window (runbook §2);
 *  - open join requests are cancelled; this account's phone(s) stop getting
 *    pushes (device tokens unlinked from the account);
 *  - the PG's stay records (rent, deposit, bills, pass link) are the PG's
 *    business records and are NOT touched — each PG is told the app account is gone.
 *  Final erasure of personal data, if the resident asks for it, follows runbook §2.
 *
 * Owner "Close my PG account": a REQUEST to the admin (residents' money records
 * are involved), stored on the owner doc and raised as a high-severity admin
 * notification. The owner can withdraw it until the admin acts.
 */

export const RESTORE_WINDOW_DAYS = 30;

export class AccountDeletionService {
  async deleteResidentAccount(uid: string, reason?: string): Promise<{ restoreUntil: string; staysNotified: number }> {
    const ref = adminDb.collection('residents').doc(uid);
    const snap = await ref.get();
    if (!snap.exists) throw new AppError(404, 'Account not found');
    if (snap.data()?.deletedAt) throw new AppError(409, 'This account is already deleted.');
    const now = Timestamp.now();
    const restoreUntil = Timestamp.fromMillis(now.toMillis() + RESTORE_WINDOW_DAYS * 86_400_000);

    await ref.update({
      deletedAt: now,
      deletionReason: reason?.trim().slice(0, 300) || null,
      restoreUntil,
      accountStatus: 'deleted',
      updatedAt: now,
    });

    // Turn the login off (reversible) and sign out every device.
    await adminAuth.updateUser(uid, { disabled: true }).catch(() => {});
    await adminAuth.revokeRefreshTokens(uid).catch(() => {});
    await clearActiveSession('resident', uid);

    // Open join requests → cancelled (history kept).
    const open = await adminDb.collection('join_requests').where('residentId', '==', uid).where('status', 'in', ['pending', 'accepted']).limit(50).get();
    if (!open.empty) {
      const b = adminDb.batch();
      open.docs.forEach((d) => b.update(d.ref, { status: 'cancelled', closedAt: now, cancelReason: 'account_deleted', updatedAt: now }));
      await b.commit();
    }

    // Stop pushes to this account's phones: device tokens are unlinked (marked,
    // not deleted) — the sender only uses tokens with a live `uid`.
    const tokens = await adminDb.collection('push_tokens').where('uid', '==', uid).limit(20).get();
    if (!tokens.empty) {
      const b = adminDb.batch();
      tokens.docs.forEach((d) => b.update(d.ref, { uid: `deleted:${uid}`, unlinkedAt: now }));
      await b.commit();
    }

    // Tell each PG the resident was staying at (their records are unchanged).
    const stays = await adminDb.collection('tenants').where('residentUid', '==', uid).limit(50).get();
    const owners = new Set(stays.docs.map((d) => d.data().ownerId as string).filter(Boolean));
    const name = (snap.data()?.name as string) || 'A resident';
    await Promise.allSettled(
      [...owners].map((ownerId) =>
        userNotificationsService.createForUser(ownerId, 'owner', {
          type: 'system',
          title: `${name} deleted their PGPass app account`,
          body: 'Their stay, bills, deposit and pass link with your PG are unchanged.',
          url: '/tenants',
          ownerId,
        })
      )
    );

    await recordEvent({
      category: 'account',
      level: 'warn',
      message: `Resident deleted their own app account (restorable for ${RESTORE_WINDOW_DAYS} days)`,
      actorUid: uid,
      targetId: uid,
    });
    await adminDb.collection('audit_logs').add({
      actorUid: uid,
      actorRole: 'resident',
      action: 'delete_own_account',
      targetType: 'resident',
      targetId: uid,
      restoreUntil,
      createdAt: now,
    });
    return { restoreUntil: restoreUntil.toDate().toISOString(), staysNotified: owners.size };
  }

  async requestOwnerClosure(ownerId: string, reason: string): Promise<{ requestedAt: string }> {
    const ref = adminDb.collection('owners').doc(ownerId);
    const snap = await ref.get();
    if (!snap.exists) throw new AppError(404, 'Account not found');
    if (snap.data()?.closureRequest?.requestedAt) throw new AppError(409, 'You have already asked to close this account.');
    const now = Timestamp.now();
    const clean = reason.trim().slice(0, 500);
    await ref.update({ closureRequest: { requestedAt: now, reason: clean }, updatedAt: now });
    const pg = (snap.data()?.pgName as string) || 'A PG';
    await notificationsService.notify({
      type: 'support_flag',
      severity: 'high',
      message: `${pg} asked to CLOSE their account: “${clean}”. Export their data for them, then suspend the account (runbook §2).`,
      relatedOwnerId: ownerId,
    });
    await adminDb.collection('audit_logs').add({
      actorUid: ownerId,
      actorRole: 'owner',
      action: 'request_account_closure',
      targetType: 'owner',
      targetId: ownerId,
      ownerId,
      reason: clean,
      createdAt: now,
    });
    return { requestedAt: now.toDate().toISOString() };
  }

  async withdrawOwnerClosure(ownerId: string): Promise<void> {
    const ref = adminDb.collection('owners').doc(ownerId);
    const snap = await ref.get();
    const req = snap.data()?.closureRequest;
    if (!req?.requestedAt) throw new AppError(409, 'There is no closure request to withdraw.');
    const now = Timestamp.now();
    // Kept as history; only the open request is cleared.
    await ref.update({
      closureRequest: null,
      closureHistory: [...((snap.data()?.closureHistory as unknown[]) ?? []), { ...req, withdrawnAt: now }].slice(-10),
      updatedAt: now,
    });
    await notificationsService.notify({
      type: 'support_flag',
      severity: 'low',
      message: `${(snap.data()?.pgName as string) || 'A PG'} withdrew their account-closure request.`,
      relatedOwnerId: ownerId,
    });
  }
}

export const accountDeletionService = new AccountDeletionService();
