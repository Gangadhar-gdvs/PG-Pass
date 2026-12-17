# PG-Pass — Operational Runbook & Incident Response

## 1. Security Incident Response

In the event of suspected key compromise, unauthorized access, or credential leak:

### Step 1: Containment
1. If Backblaze B2 keys are leaked:
   - Immediately log in to Backblaze Console and delete the compromised Application Key.
   - Generate a new restricted Application Key and update `B2_KEY_ID` and `B2_APP_KEY`.
2. If Firebase Admin credentials or cookies are suspected:
   - Call `adminAuth.revokeRefreshTokens(uid)` for affected accounts.
   - In worst-case emergency, flip `firestore.rules` to:
     ```
     rules_version = '2';
     service cloud.firestore { match /{document=**} { allow read, write: if false; } }
     ```

### Step 2: Secret Rotation
- Rotate `CRON_SECRET` in production env.
- Rotate `BACKUP_ENCRYPTION_KEY` and re-encrypt latest export.
- Push environment updates via hosting platform.

---

## 2. DPDP Resident Data Erasure (Right to Be Forgotten)

When a resident submits an official data erasure request:

1. **Verify Identity:** Confirm request from registered phone number.
2. **Move-out Check:** Ensure the tenant has formally moved out and all deposits/dues are settled.
3. **Execute Erasure:**
   - Soft-delete tenant doc: `await tenantsService.softDeleteTenant(tenantId, ownerId, 'erasure_request')`
   - Erase the associated private photos (file + record — a verified legal
     erasure is the one deliberate permanent removal; the owner's in-app
     "remove photo" is only a soft delete since 8 Dec 2026):
     ```ts
     await photosService.purgeTenantPhotos(tenantId); // retry until { remaining: 0 }
     ```
   - Anonymize tenant PII (name -> `Former Resident`, phone -> `0000000000`).
   - Revoke all portal tokens:
     ```ts
     const tokens = await adminDb.collection('portal_tokens').where('tenantId', '==', tenantId).get();
     for (const t of tokens.docs) await t.ref.delete();
     ```
4. **Log Immutable Audit:** Write PII-free audit log entry (`action: 'dpdp_erasure_fulfilled'`).

**Resident deleted their own app account (since 8 Dec 2026):** Home → "Delete my
account" (typed DELETE) turns the account off at once: Firebase Auth user
*disabled* (not deleted), all devices signed out, open join requests cancelled,
push devices unlinked, each PG told. `residents/{uid}` keeps `deletedAt`,
`restoreUntil` (30 days). The PG's stay, bills, deposit and pass link are untouched.
- **Restore (within 30 days, identity verified):** Firebase Console → Authentication
  → user → *Enable*; in `residents/{uid}` clear `deletedAt` / `accountStatus`. They
  sign in again and re-allow notifications.
- **They also want their data erased:** follow the steps above for each stay.

**Owner asked to close their PG account:** Settings → "Close my PG account" sends
a request (owner doc `closureRequest`, high-severity admin notification). Contact
the owner, give them their data (Reports → Export), make sure residents are
moved out / settled, then suspend the account (Admin → PG → Suspend). The owner
can withdraw the request until then (kept in `closureHistory`).

**Resident self-service data access (DPDP portability):** a resident can download
all their own data any time via **"Download my data"** on their home screen →
`GET /api/resident/export` (caller-scoped JSON; no tokens or other residents' data).

---

## 3. Backup & Restore

### Backup (automated)
- Nightly cron `POST /api/cron/backup` (Bearer `CRON_SECRET`) writes an encrypted
  backup to the B2 backup bucket (`B2_BACKUP_BUCKET`). It runs only when the bucket
  is set AND `BACKUP_ENCRYPTION_KEY` is valid; otherwise it is a logged no-op
  (`system_logs`, category `cron`) and reads nothing (saves the free-tier quota).
- **Key:** `BACKUP_ENCRYPTION_KEY` must be **exactly 64 hex characters** (32 bytes;
  `openssl rand -hex 32`). It is never padded or truncated. A malformed key logs a
  clear error at server start (`lib/env.ts`) and makes the cron **refuse** to run
  (HTTP 500 + an `error` event in `system_logs`; the key itself is never logged).
  Store the key outside B2 (password manager) — without it the backup is useless.
- **Format v2** — one definition, `lib/server/backup/format.ts`, used by the route,
  the drill and `tests/unit/backupFormat.test.ts` (which runs the real route):
  - `backups/<YYYY-MM-DD>/<artifact>.ndjson.gz.enc` — one per collection
    (`support_threads.messages` for the sub-collection) plus `auth-users`;
    bytes = AES-256-GCM(gzip(NDJSON)) laid out `iv(12) ‖ authTag(16) ‖ ciphertext`.
  - NDJSON line 1 is a header `{"pgpassBackup":2,"kind","path","count","createdAt"}`;
    each doc is an envelope `{"path":"<full doc path>","data":{…}}`, so no user field
    (e.g. `_id`) can clash with the doc id. Firestore types are tagged
    (`{"__pgpass":"ts"|"geo"|"ref"|"bytes"|"num"}`) and restored exactly.
  - Empty collections still get an artifact (count 0): "missing" ≠ "empty".
  - `backups/<YYYY-MM-DD>/manifest.json` (plain JSON, no PII): every artifact with
    count, bytes and sha256 — a restore checks completeness + integrity against it.
  - v1 objects (before 27 Nov 2026) still decode: `decodeArtifact(blob, key,
    { v1Collection })`; if the old key was malformed, decrypt with `legacyKeyHex(key)`.
- **Coverage:** all 31 business collections in `BACKUP_COLLECTIONS` (owners,
  properties, beds, tenants, rent_records, deposits, expenses, utility_bills,
  utr_claims, subscription_requests, staff, residents, portal_tokens,
  join_requests, admin_users, maintenance_tickets, notices, staff_tasks, visitors,
  guest_stays, assets, movein_photos, pg_reviews, property_photos, staff_ratings,
  support_threads, owner_notifications, admin_notifications, support_flags,
  audit_logs, metrics) + `support_threads/*/messages` + `join_requests/*/messages` + **Firebase Auth users**
  (uid, email, phone, name, photo, disabled, email-verified, custom claims,
  federated providers, metadata, and password hash/salt when the Admin SDK returns
  them). Deliberately excluded (`EXCLUDED_FROM_BACKUP`): `rate_limits`,
  `idempotency_keys`, `portal_lockouts`, `job_runs` (ephemeral), `push_tokens` and
  `system_logs` (diagnostics).
  A unit test scans `lib/server` + `app/api` and fails if a collection the server
  writes is neither backed up nor explicitly excluded.
- **Not in the backup:** B2 object bytes (move-in photos, gallery images, avatars —
  rely on the B2 buckets themselves), and Auth password *hash parameters* (see step 3).
- **Rolling backup on the free plan (8 Dec 2026):** Spark has no managed backups or
  PITR and 50k reads/day for the whole app, so a backup *cycle* reads at most
  `BACKUP_DAILY_READ_BUDGET` (15k) docs a night and continues the next night when the
  database is bigger. Progress lives in `job_runs/backup`; the workflow calls the
  route until it answers `done: true`. All objects of a cycle sit under
  `backups/<cycle start date>/`; big collections are split into parts
  (`<name>.partNNNN.ndjson.gz.enc`, same manifest `path`). **Restore = import every
  manifest entry.** The manifest is written last, so a folder without one is an
  unfinished cycle; use the previous complete one.
- **Targets:** RPO ≈ 24 h while the database fits one night's budget (~15k docs),
  then ≈ number of nights per cycle (e.g. 60k docs ≈ 4 nights). RTO: see the drill.

### Restore drill (run it — emulator, ₹0)
With the emulators running (`firebase emulators:start --only auth,firestore --project demo-pgpass`):

```bash
npm run restore:drill                                                   # demo-pgpass → demo-restore (Firestore + Auth)
npm run restore:drill -- --collections=all --target=demo-restore-all    # + excluded/unknown top-level collections
npm run restore:drill -- --synthetic=5000 --source=demo-drill-src --target=demo-restore-syn   # ~20k docs + 1k users
npm run restore:drill -- --naive-import --target=demo-restore-naive     # negative control: must FAIL (exit 1)
```

`scripts/restore-drill.mjs` uses the route's own exporter + encoder, writes the
artifacts and manifest to a local dir laid out like the bucket (no B2), then —
from the manifest, artifacts and key only — checks bytes + sha256, decrypts,
wipes and imports into a separate `demo-*` project (Firestore via BulkWriter, Auth
via `importUsers`), re-exports the target and compares **every** doc field by field
(Timestamps, nulls, GeoPoints, refs, bytes, a field named `_id`, a map using the
tag key) and every user (email, phone, name, disabled, claims, federated
providers). It refuses non-loopback emulator hosts and non-`demo-*` targets and
uses `BACKUP_ENCRYPTION_KEY` if valid, else an ephemeral key. `--hash-config=<json>`
(base64 `key`/`saltSeparator`, `rounds`, `memoryCost`, `algorithm:"SCRYPT"`) also
restores passwords on a real project.

**Measured 27 Nov 2026** (MacBook, local emulators, format v2; wall-clock per phase):

| Run | Data | Backup side (read+encode+store) | Restore side (fetch → integrity → decrypt → import → verify all) | Result |
|---|---|---|---|---|
| demo-pgpass (32 artifacts + auth) | 31 docs, 5 users | 78 ms | 148 ms (import 76 ms) | ✅ every doc + user equal |
| `--collections=all` (+ rate_limits, system_logs) | 39 docs, 5 users | 79 ms | 130 ms | ✅ |
| synthetic, default BulkWriter | 20,625 docs, 1,000 users, 258 KB | 1.08 s | **42.6 s** (import 41.4 s ≈ 500 docs/s; verify 1.2 s) | ✅ |
| same, `--unthrottled` | 20,625 docs, 1,000 users | 1.19 s | 2.1 s (import 0.84 s) | ✅ |
| `--naive-import` (skip typed decoding) | 31 docs | — | — | ❌ as intended (exit 1, every Timestamp doc mismatches) |

Decrypt/gunzip/parse is negligible (≈ 35 ms for 20k docs). The import dominates and
is bounded by BulkWriter's default 500/50/5 ramp (500 ops/s, +50 % every 5 min) —
Google's guidance for writing into a fresh database: ≈ 150k docs import in ~5 min,
≈ 1M in ~20 min. **On the free Spark plan the target project accepts only 20,000
document writes/day** — a larger restore can't finish in one day at ₹0: get owner
approval for a temporary paid plan (AGENTS.md §8) or restore over several days. For
pilot-sized data the human steps (fetch key, create project, re-point env, check
money totals) dominate the RTO.

### Restore procedure (test this on a NON-prod project before relying on it)
1. **Fetch** `backups/<YYYY-MM-DD>/manifest.json` and every object it lists; check
   each object's byte size and sha256 against the manifest (a missing or altered
   object fails here — not silently later).
2. **Decrypt + decode** each object with `BACKUP_ENCRYPTION_KEY`:
   `decodeArtifact(blob, key, { db: targetDb })` (AES-256-GCM `iv ‖ tag ‖ ciphertext`
   → gunzip → header + envelopes; the header count is verified; a wrong key or any
   tampering throws). *The old runbook said "decrypted JSON" and skipped gunzip.*
3. **Stand up a separate Firebase project** (never restore over live data first) and
   **re-create Auth users** from `auth-users`: `importAuthUsers(auth, users, hash?)`.
   uid, email, phone, claims (admin, staff `{role, ownerId}`, resident `{role}`),
   disabled flag and federated providers (Google…) always restore. **Passwords are
   portable only with the source project's hash parameters** (Console →
   Authentication → Users → ⋮ → *Password hash parameters*; not readable via the
   Admin SDK) — keep a copy next to the backup key. Without them, users are imported
   without passwords: owners/staff use "Forgot password"; residents on the PIN portal
   are unaffected. Restoring into the **same** project (after a data-only loss)
   avoids this entirely — Auth usually survives a Firestore incident.
4. **Import** every envelope with `db.doc(row.path).set(row.data)` via BulkWriter
   (already-decoded Timestamps/refs/bytes; sub-collection docs carry their full
   path). *The old runbook imported `JSON.parse(line)` directly, which stores every
   date as a plain map — `--naive-import` shows the verifier catching it.*
5. **Verify integrity:** per-artifact counts vs the manifest and field-level equality
   (what the drill automates), then spot-check owner money totals against the
   last-known dashboard numbers.
6. **Cut over** only after verification; re-point env to the restored project.
   Resident pass links keep working (`portal_tokens` are restored).

> ⚠️ **Format, coverage and procedure are now exercised end-to-end on the
> emulators** (above), but a **production-sized drill on real infra is still
> required before a real-resident pilot**: a real B2 upload/download of the nightly
> objects, a real (non-emulator) Firestore + Auth target with its quotas and
> latency, and one password-hash import with the real project's hash parameters.

---

## 4. Deploy checklist

Run on staging first, then production. Nothing here is automatic.

1. **Gates green locally:** `npm run typecheck`, `npm run lint`, `npm test`,
   `npm run test:rules`, `npm run build`; `npm run test:e2e` against the local
   emulator stack (README → Testing).
2. **Firestore rules + indexes** — deploy them with the app whenever
   `firestore.rules` or `firestore.indexes.json` changed:
   `firebase deploy --only firestore:rules,firestore:indexes --project <id>`.
   Wait for new indexes to finish building (Console → Firestore → Indexes)
   before sending traffic to code that needs them.
3. **Env vars** (hosting dashboard) — compare against `.env.production.example`.
   Required: Firebase public config, service account, `B2_*`, `CRON_SECRET`
   (in production the cron routes refuse the placeholder default), `BACKUP_ENCRYPTION_KEY` (64 hex).
   Optional: push (`NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`,
   `NEXT_PUBLIC_FIREBASE_VAPID_KEY`), Gmail (`GOOGLE_CLIENT_ID`,
   `GOOGLE_CLIENT_SECRET`, `SECRETS_ENCRYPTION_KEY`), `RESEND_API_KEY`, `SMS_*`.
4. **Admin deployment** — set `ADMIN_HOST` **only** on the admin project
   (comma list allowed). Its Vercel deployment/branch URLs open the admin console
   too; `/admin` on the main host redirects to the admin host. Leave it unset for
   a single-host setup (admin at `/admin`).
5. **B2 CORS** — the upload bucket must allow `PUT` from every app origin
   (`docs/B2-CORS-SETUP.md`), or photo/avatar uploads fail.
6. **Cron** — GitHub repo secrets `APP_URL` and `CRON_SECRET` must match the
   deployment. Until BOTH are set the scheduled workflow only runs its `check`
   job and skips the real jobs (green run + a notice, no failure emails). After deploy, run each job once from Actions → *Scheduled
   Maintenance & Backups* → Run workflow (metrics, backup, cleanup) and check
   Admin → System Logs (category `cron`).
7. **Smoke test** (phone width): owner login → Home tiles open their pages →
   Rooms & Beds → mark a bill paid; resident login → Discover → request to join;
   owner Join Requests → accept → chat → confirm room; resident sees the stay on
   Home; admin login (no error flash) → PGs, Residents, System Logs → Inspect.

### One-time notes for the 8 Dec 2026 release (scale audit)

- **Deploy rules AND indexes** (`boundedLiveList`, `job_runs`; 5 new indexes —
  `owners(plan, subscriptionExpiresAt)`, `rent_records(ownerId, period, status)`,
  3 × `properties` search). Wait for them to build.
- **Cron workflow changed**: jobs are resumable and called until `done: true`;
  each stays inside a Spark daily budget (billing 15k reads, backup 15k reads,
  cleanup 8k deletes). Expect the first nights to show the one-time search-keys
  backfill and the month's full billing pass in Admin → System Logs (`cron`).
- **Quota exhausted** shows users "PGPass is very busy… data is safe" (HTTP 503
  `SERVICE_BUSY`) until the quota resets (~13:30 IST). Check Firebase Console →
  Usage; frequent hits mean it's time for a paid plan (owner decision, AGENTS §8).

### One-time notes for the 5 Dec 2026 release

- **Deploy rules AND indexes**: rules changed (owner/staff docs own-only, beds
  need a residents/beds permission, staff-delegation switch, per-admin
  permissions for support chats / upgrade requests / audit log). New composite
  indexes: `tenants(ownerId, deletedAt, moveOutDate)`, `tenants(deletedAt,
  moveOutDate)`, `expenses(ownerId, period, deletedAt, amountPaise)`. Wait until
  they finish building (admin counts and the expense total fall back / error
  until then).
- **Plan expiry is now enforced** by the nightly metrics job: reminders 7 days
  and 1 day before, 7 days' grace, then Free limits. Paid owners whose plan
  already ended more than 7 days ago move to Free on the first run — check
  Admin → PG Directory for "expired" plans before deploying and renew any that
  were paid outside the app.
- **Private photos** of residents deleted 365+ days ago are now deleted by the
  nightly cleanup (with the resident record).

### One-time notes for the 1–4 Dec 2026 release

- **Residents must link existing stays once.** Stays are now linked to a
  resident account only by join-request confirm or by the stay's pass + PIN —
  never by phone (security fix P0-1). After this release, existing resident-app
  users see "Link your PG stay" on Home; owners can re-share pass links from
  Residents. New stays created from a join request link automatically.
- **Rules changed** (admins no longer read owner-scoped collections directly;
  staff reads need an active PG) → deploy rules with this release.
- **No new composite index** is required by this release (`join_requests`
  `ownerId + status + createdAt` already exists).

---

## 5. Support playbook (common owner / resident questions)

| Symptom | Cause | What to do |
|---|---|---|
| Resident: "My PG doesn't show on Home" | The stay isn't linked to their account | Owner re-shares the pass link from Residents; resident taps **Link your PG stay** on Home and enters the link + PIN (last 4 digits of the phone on the stay). Or the owner confirms a room from the resident's join request. |
| Resident: "Link failed — already linked" | The stay is linked to another account | Check with the owner which account the resident used; admin can look the resident up in Admin → Residents. Never re-link by phone. |
| Resident can't find a PG in Discover | PG not listed | Owner turns on **Settings → Public Listing**; admin checks the PG's **Discovery** feature flag in Admin → PGs → the PG. |
| Owner accepted a request but no bed is assigned | By design | Accept only opens the chat. The owner taps **Confirm room** in Join Requests once both agree. |
| Photo upload: "blocked by storage" | B2 CORS | Apply `docs/B2-CORS-SETUP.md`. |
| A tab reloads by itself after signing in elsewhere | Expected-uid guard (another account took that browser slot) | Normal; the tab shows the account now signed in. Use the account switcher for several accounts. |
| Admin sees "not an admin account" | Signed in with a non-admin account, or the admin is suspended | Check Admin → Admins (super admin); bootstrap the first admin with `scripts/bootstrapAdmin.ts`. |
| Bills of a moved-out resident show "Cancelled" | By design | Bills after move-out/delete are cancelled, not deleted; restoring the resident re-opens them. |

### Moving a resident to another bed / removing a gallery photo (8 Dec 2026)

- **Room change:** Rooms & Beds → the resident's bed → **Move bed** → pick a vacant
  bed → confirm the rent from next month. Same stay: their app link, pass, deposit
  and history stay. This month's bill is unchanged; next month's follows the new
  rent. Never move-out + re-add for a room change.
- **Gallery photo "deleted" but owner wants it off the internet** (privacy): removal
  in the app is a soft delete (hidden everywhere, file kept). Find the
  `property_photos` doc (`removed: true`) and delete its `objectKey` from the public
  B2 bucket by hand; note it in the doc (`fileRemovedAt`).

### Rent changes, advance rent, mess menu (8 Dec 2026)

- **Rent revision:** Rooms & Beds → resident's bed → **Change rent** → new rent +
  start month (this month … 12 ahead). Unpaid bills from that month follow; paid
  months keep the old rent. A future start is "scheduled" (`tenants.scheduledRent`)
  and the nightly job bills it from that month. Every change is in `rentHistory`.
- **Advance rent:** bed drawer → **Advance rent** → months (1–12) + reference. Each
  month becomes a PAID bill with its own receipt (`prepaid: true` for future months).
  If the resident moves out early, the vacate message shows the months/amount to refund.
- **Mess menu:** Notices → *Weekly mess menu* (owner edits, staff view; one per PG
  in the switcher). Residents see "Today's menu" on their stay page.

### House rules & terms (8 Dec 2026)

- Owner: **Settings → House rules & timings** (per PG in the switcher): gate / visitor /
  quiet-hour timings, tick rules from the defaults, add their own, **Publish**. Each
  save is a new version.
- New residents must tick "I accept the house rules" on the PG page before *Request to
  Join*. Residents already living there see "Accept the house rules" on their stay page
  (app) or pass page, and again after every change. The owner sees each resident's
  status in the bed drawer ("Accepted · date" / "Not accepted yet").
- "Resident says they never agreed": `tenants.rulesAcceptance` / `rulesAcceptanceHistory`
  hold version, time and where (join request / app / pass); `house_rules.previous` holds
  the prior version's text. Rules are not enforced by code beyond acceptance (it is the
  owner's agreement with the resident).

### Demo data for dev / staging (8 Dec 2026)

`npm run seed -- --target=staging --yes` loads 8 owners / 12 PGs / ~186 stays through the
production services (refuses production-looking projects; email/SMS/Gmail off during the run).
Project, app URL (pass links) and credentials come from `.env.staging` or the command line — never hardcoded.
Logins + per-account passwords: `seed/output/credentials-<target>-<project>.md` (git-ignored — keep private).
Re-running replaces the previous demo seed only. Details: `seed/README.md`.
