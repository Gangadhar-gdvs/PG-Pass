import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withCronAuth } from '@/lib/server/api/withCronAuth';
import { adminDb } from '@/lib/server/firebase-admin';
import { Timestamp, Query, type QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { photosService } from '@/lib/server/services/photos.service';
import { RETENTION_TENANT_DAYS, CLEANUP_DAILY_DELETE_BUDGET } from '@/lib/constants/limits';
import { acquireJob, timeBudget, CRON_WORK_MS } from '@/lib/server/jobs/jobRun';

// Spark free plan: 20k deletes/day for the whole app. The nightly cleanup uses
// at most CLEANUP_DAILY_DELETE_BUDGET; a backlog finishes over the next nights
// (scale audit S12, 8 Dec 2026). Expired rows are inert, so a day's delay is free.

/**
 * Delete docs matching `query` in batched pages until drained, the time budget
 * runs out, or `budget()` (deletes still allowed today) hits zero. Returns the
 * number deleted.
 */
async function purgeQuery(query: Query, budget: () => number, hasTime: () => boolean): Promise<number> {
  const PAGE = 300;
  let deleted = 0;
  for (;;) {
    const room = Math.min(PAGE, budget() - deleted);
    if (room <= 0 || !hasTime()) break;
    const snap = await query.limit(room).get();
    if (snap.empty) break;
    const batch = adminDb.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += snap.size;
    if (snap.size < room) break;
  }
  return deleted;
}

export const POST = withErrorHandler(
  withCronAuth(async () => {
    const hasTime = timeBudget(CRON_WORK_MS);
    const now = Date.now();
    const day = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10); // IST day
    const job = await acquireJob<{ deleted: number }>(`cleanup_${day}`, { deleted: 0 }, now);
    if (!job) return NextResponse.json({ success: true, done: false, busy: true });
    const usedBefore = job.state.deleted;
    let usedNow = 0;
    const left = () => CLEANUP_DAILY_DELETE_BUDGET - usedBefore - usedNow;
    const purge = async (q: Query) => {
      const n = await purgeQuery(q, left, hasTime);
      usedNow += n;
      return n;
    };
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
        if (!hasTime() || left() <= 0) break;
        const snap = await (cursor ? due.startAfter(cursor) : due).get();
        if (snap.empty) break;
        for (const t of snap.docs) {
          if (!hasTime() || left() <= 0) break;
          const photos = await photosService.purgeTenantPhotos(t.id);
          purgedPhotos += photos.deleted;
          if (photos.remaining > 0) {
            photoRetries++;
            continue;
          }
          await t.ref.delete();
          purgedTenants++;
          usedNow += 1 + photos.deleted;
        }
        cursor = snap.docs[snap.docs.length - 1];
        if (snap.size < 100) break;
      }
    }

    // 2. Portal tokens 30+ days past expiry.
    const purgedTokens = await purge(
      adminDb.collection('portal_tokens').where('expiresAt', '<=', daysAgo(30))
    );

    // 3. Expired portal lockouts.
    const purgedLockouts = await purge(
      adminDb.collection('portal_lockouts').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 4. Expired rate-limit buckets (replaces Firestore TTL on Spark free tier).
    const purgedRateLimits = await purge(
      adminDb.collection('rate_limits').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 5. Expired idempotency keys (replaces Firestore TTL on Spark free tier).
    const purgedIdempotencyKeys = await purge(
      adminDb.collection('idempotency_keys').where('expiresAt', '<=', Timestamp.fromDate(new Date(now)))
    );

    // 6. Diagnostic system_logs older than 90 days. NOTE: audit_logs are
    //    intentionally NOT purged here — they are immutable financial/security
    //    records with a much longer (or indefinite) retention requirement.
    const purgedSystemLogs = await purge(
      adminDb.collection('system_logs').where('createdAt', '<=', daysAgo(90))
    );

    // 7. Finished job markers (job_runs) older than 45 days.
    const purgedJobRuns = await purge(adminDb.collection('job_runs').where('updatedAt', '<=', daysAgo(45)));

    await job.release({ deleted: usedBefore + usedNow });
    // Done when there was time left (every query drained) or today's budget is used.
    const done = hasTime() || left() <= 0;
    return NextResponse.json({
      success: true,
      done,
      deletedToday: usedBefore + usedNow,
      dailyDeleteBudget: CLEANUP_DAILY_DELETE_BUDGET,
      purgedJobRuns,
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
