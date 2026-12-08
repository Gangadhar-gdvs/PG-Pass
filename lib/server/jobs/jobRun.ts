import 'server-only';
import { adminDb } from '../firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';

/**
 * Resumable nightly jobs (scale audit S2/S3/S12, 8 Dec 2026).
 *
 * A Vercel function gets ~30 s and Spark gives 50k reads / 20k writes / 20k
 * deletes a day, so a job can't "do everything in one request". Each job keeps
 * its progress in `job_runs/{id}`:
 *   - a LEASE (`lockedUntil`) so two runs (schedule + manual dispatch) never
 *     overlap — the second gets `busy` and the caller simply retries later;
 *   - its own `state` (cursor, counters…), saved after every unit of work, so a
 *     timeout or crash resumes where it stopped instead of starting over.
 * The GitHub workflow calls the route again while it answers `done: false`.
 *
 * `job_runs` is server-only (rules deny all client access) and not backed up
 * (progress markers only — losing them just re-runs idempotent work).
 */

export const JOB_LEASE_MS = 60_000;

export interface JobHandle<S> {
  state: S;
  /** Persist progress (keeps the lease). */
  save(state: S): Promise<void>;
  /** Persist final progress and free the lease. */
  release(state: S): Promise<void>;
}

/**
 * Take the lease on `job_runs/{id}`. Returns null when another run holds it.
 * `initial` is used when the job has no saved state yet.
 */
export async function acquireJob<S extends object>(id: string, initial: S, nowMs: number = Date.now()): Promise<JobHandle<S> | null> {
  const ref = adminDb.collection('job_runs').doc(id);
  let state: S = initial;
  const got = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : undefined;
    const lockedUntil = (data?.lockedUntil as Timestamp | undefined)?.toMillis?.() ?? 0;
    if (lockedUntil > nowMs) return false;
    state = (data?.state as S | undefined) ?? initial;
    tx.set(
      ref,
      { id, lockedUntil: Timestamp.fromMillis(nowMs + JOB_LEASE_MS), updatedAt: Timestamp.fromMillis(nowMs), state },
      { merge: true }
    );
    return true;
  });
  if (!got) return null;

  const write = (s: S, locked: boolean) =>
    ref.set(
      {
        state: s,
        lockedUntil: Timestamp.fromMillis(locked ? Date.now() + JOB_LEASE_MS : 0),
        updatedAt: Timestamp.now(),
      },
      { merge: true }
    );
  return {
    state,
    save: async (s) => {
      await write(s, true);
    },
    release: async (s) => {
      await write(s, false);
    },
  };
}

/** `() => true` while there is time left in this request's work budget. */
export function timeBudget(ms: number, startMs: number = Date.now()): () => boolean {
  const end = startMs + ms;
  return () => Date.now() < end;
}

/** Work budget per cron request: well inside the 30 s function limit. */
export const CRON_WORK_MS = 20_000;
