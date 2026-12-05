/**
 * Seeds the LOCAL Firestore + Auth EMULATORS with the mock scenario.
 *
 * SAFETY: this refuses to run unless the Firestore emulator host is set, so it
 * can never write to a real/production database. It talks only to
 * localhost:8080 (Firestore) + localhost:9099 (Auth) via the Admin SDK.
 *
 * Reused by:
 *   - the flow runners (mock/flows/*) — seeded fresh before each run
 *   - `npm run mock:seed` — populate the emulator so you can log into the real
 *     app as the mock accounts and click around every panel.
 */
import { adminAuth, adminDb } from '@/lib/server/firebase-admin';
import { users, docs } from './data/fixtures';
import { MOCK_PASSWORD } from './data/ids';

/** Hard guard: only ever run against the emulators. */
export function assertEmulator(): void {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) {
    throw new Error(
      'REFUSING TO SEED: FIRESTORE_EMULATOR_HOST is not set. The mock seed only ' +
        'runs against the local Firestore emulator (never a real database). Start ' +
        'the emulators and set NEXT_PUBLIC_USE_EMULATORS=true.'
    );
  }
}

/** Delete every doc in the collections we seed, so each run starts clean. */
async function clearCollections(): Promise<void> {
  const collections = Array.from(new Set(docs.map((d) => d.collection)));
  // Also clear collections the flows WRITE into but we don't pre-seed, so each
  // run is fully independent (no leftover bills/ratings/logs from a prior run).
  for (const extra of [
    'audit_logs',
    'utr_claims',
    'idempotency_keys',
    'owner_notifications',
    'admin_notifications',
    'utility_bills',
    'staff_tasks',
    'guest_stays',
    'visitors',
    'expenses',
    'assets',
    'pg_reviews',
    'staff_ratings',
    'join_requests',
    'support_threads',
    'portal_lockouts',
    'system_logs',
  ]) {
    if (!collections.includes(extra)) collections.push(extra);
  }
  for (const col of collections) {
    const snap = await adminDb.collection(col).get();
    const batchDeletes: Promise<unknown>[] = [];
    snap.docs.forEach((d) => batchDeletes.push(d.ref.delete()));
    await Promise.all(batchDeletes);
  }
}

/**
 * Accounts the flows themselves create (staff invites, a second admin). Removed
 * on every seed so the suite can run again against the same emulator — the
 * staff invite rightly refuses an email that already has a PGPass account.
 */
const FLOW_CREATED_EMAILS = [
  'bwarden@pgpass.mock',
  'bwarden2@pgpass.mock',
  'second@pgpass.mock',
  'staffadmin@pgpass.mock',
];

async function removeFlowCreatedUsers(): Promise<void> {
  for (const email of FLOW_CREATED_EMAILS) {
    const u = await adminAuth.getUserByEmail(email).catch(() => null);
    if (u) {
      await adminAuth.deleteUser(u.uid).catch(() => {});
      await Promise.all(
        ['staff', 'admin_users', 'residents', 'owners'].map((c) => adminDb.collection(c).doc(u.uid).delete().catch(() => {}))
      );
    }
  }
}

/** Create (or reset) the Auth users with their custom claims. */
async function seedAuthUsers(): Promise<void> {
  for (const u of users) {
    // Recreate from scratch so claims/password are deterministic each run.
    await adminAuth.deleteUser(u.uid).catch(() => {});
    await adminAuth.createUser({
      uid: u.uid,
      email: u.email,
      phoneNumber: u.phoneNumber,
      displayName: u.displayName,
      password: MOCK_PASSWORD,
      emailVerified: true,
    });
    await adminAuth.setCustomUserClaims(u.uid, u.claims);
  }
}

/** Write every Firestore fixture document. */
async function seedFirestore(): Promise<void> {
  // Chunk the writes into batches (Firestore caps a batch at 500 ops).
  for (let i = 0; i < docs.length; i += 400) {
    const batch = adminDb.batch();
    for (const d of docs.slice(i, i + 400)) {
      batch.set(adminDb.collection(d.collection).doc(d.id), d.data);
    }
    await batch.commit();
  }
}

/** Full seed: guard → clear → auth → firestore. Returns a short summary. */
export async function seed(): Promise<{ users: number; docs: number }> {
  assertEmulator();
  await clearCollections();
  await removeFlowCreatedUsers();
  await seedAuthUsers();
  await seedFirestore();
  return { users: users.length, docs: docs.length };
}
