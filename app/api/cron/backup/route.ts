import { NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withCronAuth } from '@/lib/server/api/withCronAuth';
import { adminAuth, adminDb } from '@/lib/server/firebase-admin';
import { storageProvider } from '@/lib/server/storage/provider';
import { recordEvent } from '@/lib/server/services/systemLogs.service';
import { acquireJob, timeBudget, CRON_WORK_MS } from '@/lib/server/jobs/jobRun';
import { env } from '@/lib/env';
import { BACKUP_DAILY_READ_BUDGET, BACKUP_PART_DOCS } from '@/lib/constants/limits';
import {
  BACKUP_FORMAT_VERSION,
  BACKUP_SPECS,
  authArtifact,
  backupKeyStatus,
  collectionArtifact,
  exportCollectionSlice,
  manifestKey,
  newManifest,
  toAuthUserRow,
  type Artifact,
  type ManifestEntry,
} from '@/lib/server/backup/format';

/**
 * Nightly encrypted backup to B2 — a ROLLING backup sized for the Spark free
 * plan (scale audit S3, 8 Dec 2026). Spark gives 50k document reads a day for
 * the whole app and Spark has no managed backups/PITR, so:
 *
 *  - a backup "cycle" reads at most BACKUP_DAILY_READ_BUDGET docs per IST day;
 *    a database bigger than that finishes its cycle over the next nights
 *    (objects stay under `backups/<cycle start date>/`);
 *  - each request works ≤ 20 s and saves its cursor (`job_runs/backup`), so the
 *    GitHub workflow just calls again while `done` is false;
 *  - big collections are written in parts of ≤ BACKUP_PART_DOCS docs
 *    (`<name>.partNNNN`, same manifest `path`) to keep memory flat;
 *  - the manifest (counts, bytes, sha256 per object) is written last, so a
 *    backup without a manifest is visibly incomplete.
 * Auth users don't cost Firestore reads; they are exported in parts too.
 * Format: lib/server/backup/format.ts (v2; restore = import every manifest entry).
 */
const AUTH_PART_USERS = 5_000;

interface BackupState {
  cycleDate: string | null;
  cycleCreatedAt: string | null;
  specIndex: number;
  cursor: string | null;
  part: number;
  authToken: string | null;
  authPart: number;
  authDone: boolean;
  artifacts: ManifestEntry[];
  counts: Record<string, number>;
  bytes: Record<string, number>;
  authUsers: number;
  readsDay: string | null;
  readsUsed: number;
  lastCompletedDay: string | null;
}

const fresh = (): BackupState => ({
  cycleDate: null,
  cycleCreatedAt: null,
  specIndex: 0,
  cursor: null,
  part: 0,
  authToken: null,
  authPart: 0,
  authDone: false,
  artifacts: [],
  counts: {},
  bytes: {},
  authUsers: 0,
  readsDay: null,
  readsUsed: 0,
  lastCompletedDay: null,
});

const istDay = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

export const POST = withErrorHandler(
  withCronAuth(async () => {
    const today = istDay();
    const keyState = backupKeyStatus(env.BACKUP_ENCRYPTION_KEY);

    // A malformed key must never silently weaken encryption (v1 zero-padded it).
    if (keyState === 'invalid') {
      await recordEvent({
        category: 'cron',
        level: 'error',
        message: `Nightly backup ${today} REFUSED: BACKUP_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes) — generate one with \`openssl rand -hex 32\``,
      });
      return NextResponse.json(
        { success: false, done: true, backupDate: today, error: 'Backup refused: BACKUP_ENCRYPTION_KEY is malformed (expected 64 hex characters).' },
        { status: 500 }
      );
    }

    const bucket = env.B2_BACKUP_BUCKET;
    if (!bucket || keyState !== 'valid') {
      // Not configured: don't burn the free read quota for nothing.
      await recordEvent({
        category: 'cron',
        level: bucket ? 'warn' : 'info',
        message: `Nightly backup ${today}: skipped — ${bucket ? 'BACKUP_ENCRYPTION_KEY not set' : 'B2 backup bucket not configured'}`,
      });
      return NextResponse.json({
        success: true,
        done: true,
        backupDate: today,
        backupConfigured: false,
        encryptedToB2: false,
        collectionCounts: {},
        uploadedBytes: {},
      });
    }

    const job = await acquireJob<BackupState>('backup', fresh());
    if (!job) return NextResponse.json({ success: true, done: false, busy: true, backupConfigured: true });
    const st: BackupState = { ...fresh(), ...job.state };
    const key = env.BACKUP_ENCRYPTION_KEY!;
    const hasTime = timeBudget(CRON_WORK_MS);

    if (st.readsDay !== today) {
      st.readsDay = today;
      st.readsUsed = 0;
    }
    if (!st.cycleDate) {
      if (st.lastCompletedDay === today) {
        await job.release(st);
        return NextResponse.json({ success: true, done: true, backupConfigured: true, alreadyDoneToday: true, backupDate: today });
      }
      Object.assign(st, fresh(), { readsDay: st.readsDay, readsUsed: st.readsUsed, lastCompletedDay: st.lastCompletedDay });
      st.cycleDate = today;
      st.cycleCreatedAt = new Date().toISOString();
    }
    const date = st.cycleDate!;
    const createdAt = st.cycleCreatedAt!;

    const upload = async ({ blob, entry }: Artifact) => {
      await storageProvider.putObject(bucket, entry.objectKey, blob, 'application/octet-stream');
      const head = await storageProvider.headObject(bucket, entry.objectKey);
      if (head.contentLength !== blob.length) {
        throw new Error(`Backup verification failed for ${entry.objectKey}: sent ${blob.length} bytes, stored ${head.contentLength}`);
      }
      st.artifacts.push(entry);
      st.bytes[entry.path] = (st.bytes[entry.path] ?? 0) + blob.length;
    };

    let finishedCycle = false;
    while (hasTime()) {
      if (st.specIndex < BACKUP_SPECS.length) {
        const room = Math.min(BACKUP_PART_DOCS, BACKUP_DAILY_READ_BUDGET - st.readsUsed);
        if (room <= 0) break; // today's read budget is used — continue tomorrow
        const spec = BACKUP_SPECS[st.specIndex];
        const slice = await exportCollectionSlice(adminDb, spec, st.cursor, room);
        st.readsUsed += slice.reads;
        // Empty collections still get a (count 0) object — "missing" ≠ "empty".
        if (slice.docs.length || st.part === 0) {
          await upload(collectionArtifact(date, spec.path, slice.docs, key, createdAt, st.part));
          st.counts[spec.path] = (st.counts[spec.path] ?? 0) + slice.docs.length;
          st.part++;
        }
        if (slice.finished) {
          st.specIndex++;
          st.cursor = null;
          st.part = 0;
        } else {
          st.cursor = slice.cursor;
        }
      } else if (!st.authDone) {
        const rows = [];
        let token: string | undefined = st.authToken ?? undefined;
        do {
          const page = await adminAuth.listUsers(1000, token);
          rows.push(...page.users.map(toAuthUserRow));
          token = page.pageToken;
        } while (token && rows.length < AUTH_PART_USERS);
        await upload(authArtifact(date, rows, key, createdAt, st.authPart));
        st.authUsers += rows.length;
        st.authPart++;
        st.authToken = token ?? null;
        st.authDone = !token;
      } else {
        const manifest = newManifest(date, createdAt);
        manifest.artifacts = st.artifacts;
        await storageProvider.putObject(bucket, manifestKey(date), Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'), 'application/json');
        const totalDocs = Object.values(st.counts).reduce((a, b) => a + b, 0);
        await recordEvent({
          category: 'cron',
          level: 'info',
          message: `Backup ${date}: ${totalDocs} docs in ${BACKUP_SPECS.length} collections + ${st.authUsers} auth users · ${st.artifacts.length} objects uploaded+verified to B2 (format v${BACKUP_FORMAT_VERSION})`,
          details: { collectionCounts: st.counts, uploadedBytes: st.bytes, authUsers: st.authUsers, finishedOn: today },
        });
        finishedCycle = true;
        break;
      }
      await job.save(st);
    }

    const result = {
      success: true,
      backupConfigured: true,
      encryptedToB2: true,
      formatVersion: BACKUP_FORMAT_VERSION,
      backupDate: date,
      collectionCounts: { ...st.counts },
      uploadedBytes: { ...st.bytes },
      authUsers: st.authUsers,
      readsUsedToday: st.readsUsed,
      dailyReadBudget: BACKUP_DAILY_READ_BUDGET,
      complete: finishedCycle,
      // Done for today when the cycle finished OR today's read budget is used.
      done: finishedCycle || st.readsUsed >= BACKUP_DAILY_READ_BUDGET,
    };
    if (finishedCycle) {
      st.lastCompletedDay = today;
      st.cycleDate = null;
      st.artifacts = [];
    }
    await job.release(st);
    return NextResponse.json(result);
  })
);
