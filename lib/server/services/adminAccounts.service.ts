import 'server-only';
import { adminAuth, adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { recordEvent } from './systemLogs.service';
import { ACCOUNT_STATUS } from '@/lib/constants/status';
import { Timestamp } from 'firebase-admin/firestore';
import { clearActiveSession } from '../auth/sessionRegistry';

type TargetType = 'owner' | 'staff' | 'tenant';

/**
 * Admin account suspension/reactivation. Owns the custom-claim writes, token
 * revocation, portal-token invalidation, and audit logging for the
 * `/api/admin/accounts` route so it stays a thin auth + validation layer.
 */
export class AdminAccountsService {
  /**
   * Suspend or reactivate an owner / staff / tenant account. For owners & staff
   * this also flips the `suspended` custom claim and (on suspend) revokes refresh
   * tokens so the block takes effect immediately; suspending a tenant revokes
   * their active portal tokens. Writes an audit_log + admin log event.
   */
  async setAccountStatus(params: {
    targetType: TargetType;
    targetId: string;
    suspend: boolean;
    reason: string;
    actorUid: string;
  }): Promise<string> {
    const { targetType, targetId, suspend, reason, actorUid } = params;
    const newStatus = suspend ? ACCOUNT_STATUS.SUSPENDED : ACCOUNT_STATUS.ACTIVE;
    const now = Timestamp.now();

    if (targetType === 'owner' || targetType === 'staff') {
      // Never suspend an ADMIN account through this route (that's the super
      // admin's Admins panel), and never wipe unrelated claims.
      const user = await adminAuth.getUser(targetId).catch(() => null);
      if (user?.customClaims?.admin) {
        throw new AppError(403, 'Admin accounts are managed from the Admins panel.');
      }
    }

    if (targetType === 'owner') {
      const ownerRef = adminDb.collection('owners').doc(targetId);
      if (!(await ownerRef.get()).exists) throw new AppError(404, 'Owner not found');
      const current = (await adminAuth.getUser(targetId)).customClaims || {};
      await adminAuth.setCustomUserClaims(targetId, { ...current, suspended: suspend, role: 'owner' });
      await ownerRef.update({ accountStatus: newStatus, updatedAt: now });
      // A suspended PG disappears from public search / its PG page and stops
      // taking join requests (discovery reads `ownerSuspended` off the property).
      const props = await adminDb.collection('properties').where('ownerId', '==', targetId).limit(200).get();
      if (!props.empty) {
        const batch = adminDb.batch();
        props.docs.forEach((d) => batch.update(d.ref, { ownerSuspended: suspend, updatedAt: now }));
        await batch.commit();
      }
      if (suspend) {
        // End the owner's AND their wardens' live sessions now (rules also stop
        // staff reads of a suspended PG). Reactivation requires a fresh sign-in.
        await adminAuth.revokeRefreshTokens(targetId);
        await clearActiveSession('owner', targetId);
        const staffSnap = await adminDb.collection('staff').where('ownerId', '==', targetId).limit(100).get();
        await Promise.all(
          staffSnap.docs.map(async (d) => {
            await adminAuth.revokeRefreshTokens(d.id).catch(() => {});
            await clearActiveSession('staff', d.id);
          })
        );
      }
    } else if (targetType === 'staff') {
      const staffRef = adminDb.collection('staff').doc(targetId);
      const staffDoc = await staffRef.get();
      if (!staffDoc.exists) throw new AppError(404, 'Staff not found');
      const staffData = staffDoc.data()!;
      await adminAuth.setCustomUserClaims(targetId, {
        role: 'staff',
        ownerId: staffData.ownerId,
        suspended: suspend,
      });
      await staffRef.update({ accountStatus: newStatus, updatedAt: now });
      if (suspend) {
        await adminAuth.revokeRefreshTokens(targetId);
        await clearActiveSession('staff', targetId);
      }
    } else {
      const tenantRef = adminDb.collection('tenants').doc(targetId);
      if (!(await tenantRef.get()).exists) throw new AppError(404, 'Tenant not found');
      await tenantRef.update({ accountStatus: newStatus, updatedAt: now });
      if (suspend) {
        const tokensSnap = await adminDb
          .collection('portal_tokens')
          .where('tenantId', '==', targetId)
          .get();
        const batch = adminDb.batch();
        tokensSnap.docs.forEach((d) => batch.update(d.ref, { revokedAt: now }));
        await batch.commit();
      }
    }

    await adminDb.collection('audit_logs').add({
      actorUid,
      actorRole: 'admin',
      action: `${suspend ? 'suspend' : 'reactivate'}_${targetType}`,
      targetType,
      targetId,
      reason,
      createdAt: now,
    });
    await recordEvent({
      category: 'account',
      level: suspend ? 'warn' : 'info',
      message: `Admin ${suspend ? 'suspend' : 'reactivate'}ed ${targetType} ${targetId} · reason: ${reason}`,
      actorUid,
      targetId,
    });

    return newStatus;
  }
}

export const adminAccountsService = new AdminAccountsService();
