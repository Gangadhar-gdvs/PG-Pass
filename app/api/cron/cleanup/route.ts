import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withCronAuth } from '@/lib/server/api/withCronAuth';
import { adminDb } from '@/lib/server/firebase-admin';
import { Timestamp, Query, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { photosService } from '@/lib/server/services/photos.service';
import { RETENTION_TENANT_DAYS } from '@/lib/constants/limits';

/**
 * Delete every doc matching `query`, in batched pages, until drained or a hard
 * safety cap is hit (so a single cron run can't run unbounded). Replaces the old
 * `limit(50)` + per-doc `.delete()` which never caught up on a backlog and was
 * slow (one round-trip per doc). Returns the number deleted.
 */
async function purgeQuery(query: Query, maxDocs = 5000): Promise<number> {
  const PAGE = 300;
  let deleted = 0;
  for (;;) {
    if (deleted >= maxDocs) break;
    const snap = await query.limit(PAGE).get();
    if (snap.empty) break;
    const batch = adminDb.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < PAGE) break;
  }
  return deleted;
}

export const POST = withErrorHandler(
  withCronAuth(async () => {
    const now = Date.now();
    const daysAgo = (d: number) => Timestamp.fromDate(new Date(now - d * 24 * 60 * 60 * 1000));

    // 1. Soft-deleted residents past the documented retention period
    //    (docs/data-inventory.md: kept 365 days for tax/accounting). Purging
    //    after the 7-day undo window destroyed tenancy history and orphaned
    //    their rent records (AGENTS §6).
    //    Their private photos are deleted with them (decision 5 Dec 2026); a
    //    resident whose photos couldn't all be deleted is kept for tomorrow.
    let purgedTenants = 0;
    let purgedPhotos = 0;
    let photoRetries = 0;
    {
      const due = adminDb
        .collection('tenants')
        .where('deletedAt', '<=', daysAgo(RETENTION_TENANT_DAYS))
        .orderBy('deletedAt')
        .limit(100);
      let cursor: QueryDocumentSnapshot | undefined;
      for (let page = 0; page < 50; page++) {
        const snap = await (cursor ? due.startAfter(cursor) : due).get();
        if (snap.empty) break;
        for (const t of snap.docs) {
          const photos = await photosService.purgeTenantPhotos(t.id);
          purgedPhotos += photos.deleted;
          if (photos.remaining > 0) {
            photoRetries++;
            continue;
          }
          await t.ref.delete();
          purgedTenants++;
        }
        cursor = snap.docs[snap.docs.length - 1];
        if (snap.size < 100) break;
      }
    }

    // 2. Portal tokens 30+ days past expiry.
    const purgedTokens = await purgeQuery(
      adminDb.collection('portal_tokens').where('expiresAt', '<=', daysAgo(30))
    );

    // 3. Expired portal lockouts.
    const purgedLockouts = await purgeQuery(
      adminDb.collection('portal_lockouts').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 4. Expired rate-limit buckets (replaces Firestore TTL on Spark free tier).
    const purgedRateLimits = await purgeQuery(
      adminDb.collection('rate_limits').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 5. Expired idempotency keys (replaces Firestore TTL on Spark free tier).
    const purgedIdempotencyKeys = await purgeQuery(
      adminDb.collection('idempotency_keys').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 6. Diagnostic system_logs older than 90 days. NOTE: audit_logs are
    //    intentionally NOT purged here — they are immutable financial/security
    //    records with a much longer (or indefinite) retention requirement.
    const purgedSystemLogs = await purgeQuery(
      adminDb.collection('system_logs').where('createdAt', '<=', daysAgo(90))
    );

    return NextResponse.json({
      success: true,
      purgedTenants,
      purgedPhotos,
      photoRetries,
      purgedTokens,
      purgedLockouts,
      purgedRateLimits,
      purgedIdempotencyKeys,
      purgedSystemLogs,
    });
  })
);
