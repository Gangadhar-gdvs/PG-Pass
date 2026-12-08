import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withCronAuth } from '@/lib/server/api/withCronAuth';
import { adminDb } from '@/lib/server/firebase-admin';
import { RENT_STATUS, ACCOUNT_STATUS } from '@/lib/constants/status';
import { todayIST, currentPeriodIST, shiftPeriodBy } from '@/lib/utils';
import { Timestamp } from 'firebase-admin/firestore';
import { acquireJob, timeBudget, CRON_WORK_MS } from '@/lib/server/jobs/jobRun';
import { runRentGeneration } from '@/lib/server/services/rentGeneration.service';
import { discoveryService } from '@/lib/server/services/discovery.service';

/**
 * Nightly job, resumable (scale audit S2, 8 Dec 2026). Call it again while it
 * answers `done: false` (.github/workflows/cron.yml loops). Each request:
 *  1. once per IST day: platform metrics + plan-expiry reminders/downgrades;
 *  2. next month's bills — a resumable full pass once per period, then cheap
 *     incremental passes (lib/server/services/rentGeneration.service.ts).
 */
export const POST = withErrorHandler(
  withCronAuth(async (_req: NextRequest) => {
    const hasTime = timeBudget(CRON_WORK_MS);
    const todayStr = todayIST(); // IST calendar day (metrics doc id; read by adminOverview)

    // ---- 1. Daily part (once per day; count() aggregations are ~1 read per 1000 entries)
    let daily: Record<string, unknown> = { skipped: true };
    const dailyJob = await acquireJob<{ done: boolean }>(`daily_${todayStr}`, { done: false });
    if (dailyJob && !dailyJob.state.done) {
      const now = Timestamp.now();
      const [ownersSnap, tenantsSnap, movedOutSnap, bedsSnap] = await Promise.all([
        adminDb.collection('owners').where('accountStatus', '==', ACCOUNT_STATUS.ACTIVE).count().get(),
        adminDb.collection('tenants').where('deletedAt', '==', null).count().get(),
        // Moved-out residents keep their record (history) — not active residents.
        adminDb.collection('tenants').where('deletedAt', '==', null).where('moveOutDate', '>', '').count().get(),
        adminDb.collection('beds').count().get(),
      ]);
      const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const staleCount = (
        await adminDb
          .collection('rent_records')
          .where('status', '==', RENT_STATUS.VERIFY)
          .where('claimedAt', '<=', Timestamp.fromDate(threeDaysAgo))
          .count()
          .get()
      ).data().count;

      await adminDb.collection('metrics').doc(todayStr).set({
        date: todayStr,
        activeOwnersCount: ownersSnap.data().count,
        activeResidentsCount: Math.max(0, tenantsSnap.data().count - movedOutSnap.data().count),
        totalBedsCount: bedsSnap.data().count,
        staleClaimsCount: staleCount,
        updatedAt: now,
      });

      // Paid plans: reminders before the end date, 7 days' grace, then Free.
      const plans = await subscriptionsService.runExpiryJob().catch(() => ({ reminded: 0, downgraded: 0, failed: true }));
      await dailyJob.release({ done: true });
      daily = { skipped: false, staleClaimsFound: staleCount, plans };
    } else if (dailyJob) {
      await dailyJob.release(dailyJob.state);
    }

    // ---- 2. Next month's bills (IST period arithmetic — see shiftPeriodBy)
    const nextPeriod = shiftPeriodBy(currentPeriodIST(), 1); // YYYY-MM
    const rent = await runRentGeneration({ nextPeriod, todayIst: todayStr, hasTime });

    // ---- 3. One-time: public search keys for PGs listed before 8 Dec 2026.
    const searchKeys = hasTime() ? await discoveryService.backfillSearchKeys(hasTime) : { done: false, updated: 0 };

    return NextResponse.json({
      success: true,
      done: rent.done,
      metricsDate: todayStr,
      daily,
      rentPeriod: nextPeriod,
      rentMode: rent.mode,
      busy: rent.busy ?? false,
      budgetExhausted: rent.budgetExhausted ?? false,
      searchKeys,
      processedTenants: rent.processed,
      generatedRentRecords: rent.generated,
      skippedNoRent: rent.skippedNoRent, // rent couldn't be determined (no bill made)
      skippedNotResident: rent.skippedNotResident, // moved out / bed vacant or re-let
    });
  })
);
