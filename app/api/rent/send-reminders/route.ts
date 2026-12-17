import { NextRequest, NextResponse } from 'next/server';
import { timeBudget, CRON_WORK_MS } from '@/lib/server/jobs/jobRun';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { adminDb } from '@/lib/server/firebase-admin';
import { getOwnerGmailStatus } from '@/lib/server/services/gmail.service';
import { rentService } from '@/lib/server/services/rent.service';
import { recordEvent } from '@/lib/server/services/systemLogs.service';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import { RENT_STATUS } from '@/lib/constants/status';
import { getCurrentPeriod } from '@/lib/utils';
import type { RentRecord } from '@/types';

/**
 * ONE-BUTTON "send rent reminders from my own Gmail". Finds this period's unpaid
 * rent records, looks up each resident's email, and emails them directly from the
 * owner's connected Gmail — no manual Gmail, no WhatsApp tabs. Idempotency is
 * soft (we stamp lastRemindedAt); residents without an email are skipped and
 * reported so the owner can WhatsApp those.
 */
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;

        const gmail = await getOwnerGmailStatus(ownerId);
        if (!gmail.available) throw new AppError(400, 'Email reminders are not enabled on this server.', 'GMAIL_UNAVAILABLE');
        if (!gmail.connected) throw new AppError(400, 'Connect your Gmail in Settings to send email reminders.', 'GMAIL_NOT_CONNECTED');

        let body: { period?: string; cursor?: string } = {};
        try {
          body = await req.json();
        } catch {
          /* period optional */
        }
        const period = body.period || getCurrentPeriod();
        const cursor = typeof body.cursor === 'string' && body.cursor.length < 200 ? body.cursor : undefined;

        // Owner profile for PG name + the from-name on the email.
        const ownerSnap = await adminDb.collection('owners').doc(ownerId).get();
        const pgName = (ownerSnap.data()?.pgName as string) || 'Your PG';
        const upiId = (ownerSnap.data()?.upiId as string) || '';

        // Unpaid bills only (a 'verify' bill was already paid by the resident and
        // waits for the owner), paged by id. A big PG is sent in rounds: each
        // request works ≤ 20 s and returns `nextCursor`; the dashboard calls
        // again until it is null (scale audit S5 — this used to read the first
        // 200 bills, paid ones included, and time out at ~40 emails).
        const hasTime = timeBudget(CRON_WORK_MS);
        const PAGE = 50;
        let sent = 0;
        const skipped: Array<{ tenantName?: string; reason: string }> = [];
        let nextCursor: string | null = cursor ?? null;
        let finished = false;
        let triedAny = false;

        while (hasTime()) {
          let q = adminDb
            .collection('rent_records')
            .where('ownerId', '==', ownerId)
            .where('period', '==', period)
            .where('status', '==', RENT_STATUS.PENDING)
            .orderBy('__name__')
            .limit(PAGE);
          if (nextCursor) q = q.startAfter(nextCursor);
          const snap = await q.get();
          const unpaid = snap.docs.map((d) => ({ ...d.data(), id: d.id } as RentRecord));

          // A few at a time (one-by-one hit the 30 s limit; all at once trips
          // Gmail's per-user rate limit).
          const CONCURRENCY = 5;
          let stoppedAt = -1;
          for (let i = 0; i < unpaid.length; i += CONCURRENCY) {
            // Check the budget before every round, not only between pages —
            // a page of 50 is 10 Gmail rounds and could overrun 30 s.
            // (The first round of a request always runs, so every request
            // makes progress and a null cursor really means "all done".)
            if (triedAny && !hasTime()) {
              stoppedAt = i;
              break;
            }
            triedAny = true;
            const results = await Promise.all(
              unpaid
                .slice(i, i + CONCURRENCY)
                .map((r) => rentService.sendEmailReminderForRecord({ ownerId, record: r, pgName, upiId }))
            );
            for (const result of results) {
              if (result.outcome === 'sent') {
                sent++;
              } else {
                const reason =
                  result.outcome === 'no_email'
                    ? 'no email on file'
                    : result.outcome === 'throttled'
                      ? 'reminded recently'
                      : 'send failed';
                skipped.push({ tenantName: result.tenantName, reason });
              }
            }
          }
          if (stoppedAt >= 0) {
            // Resume right after the last bill actually tried.
            if (stoppedAt > 0) nextCursor = unpaid[stoppedAt - 1].id;
            break;
          }
          if (snap.docs.length) nextCursor = snap.docs[snap.docs.length - 1].id;
          if (snap.size < PAGE) {
            finished = true;
            break;
          }
        }
        if (finished) nextCursor = null;

        await recordEvent({
          category: 'comms',
          level: 'info',
          message: `Gmail rent reminders: ${sent} sent, ${skipped.length} skipped (${period})`,
          ownerId,
        });

        return NextResponse.json({ sent, skippedCount: skipped.length, skipped: skipped.slice(0, 200), nextCursor });
      },
      // A 500-bed PG needs several rounds (nextCursor) — room for ~4 full runs / 5 min.
      { tier: 'sensitive', key: 'uid', maxRequests: 30, windowSeconds: 300 }
    ),
    { roles: ['owner', 'staff'], permission: STAFF_PERMISSIONS.COLLECT_RENT }
  )
);
