import 'server-only';
import { adminDb } from '../firebase-admin';
import { hashToken, constantTimeEqual } from './tokens';
import { AppError } from '../api/withErrorHandler';
import { recordEvent } from '../services/systemLogs.service';
import {
  PORTAL_PIN_MAX_ATTEMPTS,
  PORTAL_PIN_LOCKOUT_MINUTES,
} from '@/lib/constants/limits';
import { Timestamp } from 'firebase-admin/firestore';

export interface VerifiedPortalSession {
  tokenHash: string;
  ownerId: string;
  tenantId: string;
}

/**
 * Validates a resident's raw portal token and 4-digit PIN with brute-force lockout protections.
 */
export async function verifyPortalSession(
  token: string,
  pin: string
): Promise<VerifiedPortalSession> {
  if (!token || typeof token !== 'string') {
    throw new AppError(404, 'Portal link not found');
  }

  const cleanPin = pin?.trim();
  if (!cleanPin || cleanPin.length !== 4 || !/^\d{4}$/.test(cleanPin)) {
    throw new AppError(400, 'Please enter a valid 4-digit PIN');
  }

  const tokenHash = hashToken(token);
  const now = Date.now();

  // 1. Fetch portal_tokens/{tokenHash} first — an unknown token costs no write.
  const portalTokenRef = adminDb.collection('portal_tokens').doc(tokenHash);
  const portalTokenSnap = await portalTokenRef.get();

  if (!portalTokenSnap.exists) {
    throw new AppError(404, 'Portal link not found or has expired');
  }

  const tokenData = portalTokenSnap.data()!;

  // Check expiration, revocation, singleUse
  const expiresAtMs = tokenData.expiresAt?.toMillis() || 0;
  if (expiresAtMs > 0 && expiresAtMs < now) {
    throw new AppError(404, 'Portal link has expired');
  }
  if (tokenData.revokedAt) {
    throw new AppError(404, 'Portal link has been revoked');
  }
  if (tokenData.singleUse && tokenData.usedAt) {
    throw new AppError(404, 'Portal link has already been used');
  }

  // 2. RESERVE this attempt atomically BEFORE evaluating the PIN. The old
  // read-then-write let many parallel guesses all see "0 attempts" and bypass
  // the cap; now each guess consumes one of the PORTAL_PIN_MAX_ATTEMPTS slots.
  const lockoutRef = adminDb.collection('portal_lockouts').doc(tokenHash);
  const windowMs = PORTAL_PIN_LOCKOUT_MINUTES * 60 * 1000;
  const attempts = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(lockoutRef);
    const d = snap.data();
    const lockedUntilMs = d?.lockedUntil?.toMillis?.() || 0;
    if (lockedUntilMs > now) {
      const remainingMinutes = Math.ceil((lockedUntilMs - now) / 60000);
      throw new AppError(
        429,
        `Too many failed attempts. Access is locked for ${remainingMinutes} more minute(s).`
      );
    }
    const windowOpen = (d?.expiresAt?.toMillis?.() || 0) > now;
    const prev = windowOpen ? d?.attempts || 0 : 0;
    if (prev >= PORTAL_PIN_MAX_ATTEMPTS) {
      tx.set(
        lockoutRef,
        { lockedUntil: Timestamp.fromMillis(now + windowMs), expiresAt: Timestamp.fromMillis(now + windowMs * 2) },
        { merge: true }
      );
      throw new AppError(429, `Too many failed attempts. Account locked for ${PORTAL_PIN_LOCKOUT_MINUTES} minutes.`);
    }
    tx.set(
      lockoutRef,
      { attempts: prev + 1, lockedUntil: null, expiresAt: Timestamp.fromMillis(now + windowMs * 2) },
      { merge: true }
    );
    return prev + 1;
  });

  // 3. Load tenant record
  const tenantRef = adminDb.collection('tenants').doc(tokenData.tenantId);
  const tenantSnap = await tenantRef.get();
  if (!tenantSnap.exists) {
    throw new AppError(404, 'Tenant record not found');
  }

  const tenantData = tenantSnap.data()!;
  if (tenantData.deletedAt || tenantData.accountStatus === 'suspended') {
    throw new AppError(403, 'Tenant account is inactive');
  }

  // Compute last 4 digits of phone
  const phoneCleaned = (tenantData.phone || '').replace(/\D/g, '');
  const expectedPin =
    tenantData.phoneLast4 || phoneCleaned.slice(-4) || '0000';

  // 4. Verify PIN in constant time
  const isPinValid = constantTimeEqual(cleanPin, expectedPin);

  if (!isPinValid) {
    // The attempt was already counted in step 2; lock once the cap is reached.
    if (attempts >= PORTAL_PIN_MAX_ATTEMPTS) {
      await lockoutRef.set(
        { lockedUntil: Timestamp.fromMillis(now + windowMs), expiresAt: Timestamp.fromMillis(now + windowMs * 2) },
        { merge: true }
      );
      await recordEvent({
        category: 'security',
        level: 'warn',
        message: `Portal PIN lockout after ${attempts} failed attempts for tenant ${tokenData.tenantId}`,
        ownerId: tokenData.ownerId,
        targetId: tokenData.tenantId,
      });
      throw new AppError(
        429,
        `Too many failed attempts. Account locked for ${PORTAL_PIN_LOCKOUT_MINUTES} minutes.`
      );
    }

    const attemptsLeft = PORTAL_PIN_MAX_ATTEMPTS - attempts;
    throw new AppError(
      401,
      `Incorrect PIN. ${attemptsLeft} attempt(s) remaining.`
    );
  }

  // 5. Successful PIN unlock -> clear the attempt counter
  await lockoutRef.delete().catch(() => {});

  return {
    tokenHash,
    ownerId: tokenData.ownerId,
    tenantId: tokenData.tenantId,
  };
}
