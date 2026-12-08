# PGPass — Scale & Production Audit (8 Dec 2026)

**Question asked:** is PGPass ready for real users at scale: thousands of owners and PGs,
lakhs of residents, PGs with hundreds of beds, many admins and staff?

**Hard constraint (owner, 8 Dec 2026):** stay on the **Firebase Spark (free) plan**. No Blaze, no
card on any plan, **₹0 spend until the product earns money**. Spark gives the whole app **50,000
document reads, 20,000 writes and 20,000 deletes a day**, 1 GiB of data, and has **no TTL, no
managed backups, no point-in-time recovery** (Google's Firestore quota docs: these "don't include
free usage — you must enable billing"). Every fix below is designed to that budget.

The two earlier audits (`AUDIT-2026-12-01.md`, `AUDIT-2026-12-05.md`) covered per-flow
correctness and security. This one covers what they didn't: **behaviour at volume**, **free-tier
quota behaviour**, **hard deletes**, and **missing everyday PG flows**.

Legend: 🟢 fixed in this audit · ⚪ accepted / not needed · 🟡 owner decision / known limit.

---

## 1. Findings and fixes

| # | Finding (what breaks, at what scale) | Result |
|---|---|---|
| **S1** | Owner's live Beds, Residents and this month's Rent lists stopped at **100 documents**, enforced by the rules, while the Pro plan sells **500 beds**. A 300-bed PG saw a third of its beds and residents, and Home and Rooms & Beds totals were wrong, with no warning. | 🟢 Live window raised to `LIVE_LIST_LIMIT` = **1000** for `beds`, `tenants` and `rent_records` (rules `boundedLiveList()`; every other list stays ≤ 100). A full list shows a "Showing the first N" notice on Residents and Rooms & Beds. Rules tests check 1000 is allowed and 1001 refused. |
| **S2** | Nightly billing read **every resident ever added** (moved-out included), plus their next bill and bed, **in one 30 s request**, every night. Past a few thousand residents it times out, so **no bills get generated**. It also cost about 3 reads per resident per night (5,000 residents ≈ 15k reads, 30% of Spark's day). | 🟢 `rentGeneration.service.ts`: per billing month, **one full pass** (resumable by cursor across requests), then each night only an **incremental pass** over residents changed since the last pass (`updatedAt`; every tenant write sets it). A lease lock means two runs never overlap. **Daily read budget** `RENTGEN_DAILY_READ_BUDGET` = 15k: a bigger pass simply continues the next night (bills are made a month ahead). `tests/unit/rentGenerationJob.test.ts` |
| **S3** | Nightly backup loaded **the entire database into memory in one 30 s request** and read every document every night. On Spark that works up to about 40k docs; after that **backups silently stop**. | 🟢 **Rolling backup** (`/api/cron/backup`): reads at most `BACKUP_DAILY_READ_BUDGET` = 15k docs a day; a bigger database finishes its cycle over the next nights (all objects under `backups/<cycle start date>/`). Collections are written in parts of ≤ 2,000 docs (`<name>.partNNNN`); the manifest is written last. Small databases produce exactly the old layout. **Join-request chats were never backed up**; they now are. Format test updated (9/9). |
| **S4** | Plan-expiry job read up to 1,000 paid owners every night and **silently skipped the rest**. | 🟢 Reads only plans ending within 7 days or in grace, paged by end date (new index `owners(plan, subscriptionExpiresAt)`). |
| **S5** | "Email all unpaid" read the **first 200 bills** (paid ones included) and sent them all in one request. A 500-bed PG timed out after about 40 emails, and residents past bill 200 were never reminded. | 🟢 Reads **pending bills only**, pages through them, and works ≤ 20 s per call, returning `nextCursor`. The dashboard sends in rounds ("Emailed N so far…"). |
| **S6** | Publishing a notice fired up to **500 Gmail + 500 push + 500 writes at once** inside one request, tripping Gmail's per-user rate limit and the function timeout. "Message residents" did the same with 100. | 🟢 `runPool`: bounded concurrency inside a time budget. In-app + push first, then email. Anyone not reached is logged ("delivered to X/Y"), and the notice is always on the resident's stay page anyway. |
| **S7** | Public PG search read the **first 50 listed PGs in a city by document id** and filtered *those* by name or area. With 2,000 PGs in a city, "Koramangala" found almost nothing, and there was no "load more". | 🟢 Each PG now carries `cityKey` + `searchKeys` (words and their prefixes from name, area and city, including Indic scripts). The search is an indexed query with cursor paging and a "Show more PGs" button. Existing PGs get keys from a one-time resumable step in the nightly job; until then the old query is merged in. 3 new indexes. |
| **S8** | A PG **suspended by the admin** (e.g. for fraud) **stayed in public search** and still accepted join requests. | 🟢 Suspend/reactivate mirrors `ownerSuspended` onto the owner's properties. Search, the PG page and join requests all check `isPubliclyVisible()`. |
| **S9** | Sign-in and resident sign-up allowed **10 per minute per IP**. A PG onboarding its residents on its own Wi-Fi, or Jio/Airtel carrier NAT (thousands of phones behind one IP), would lock out real people. | 🟢 60/min per IP for sign-in and sign-up, 30/min for raising an issue. These routes need a valid Firebase ID token or pass + PIN anyway; Firebase Auth stops password guessing. The client IP now comes from platform-set headers first. |
| **S10** | Every browser error was a Firestore write (plus a rate-limit write). One bad release across thousands of phones = a write storm on a 20k/day quota. | 🟢 The browser sends each error at most once per 10 min and at most 20 per page. The server folds repeats of the same error into **one doc per hour** with a `count` (Admin → System Logs shows "×N this hour"). |
| **S11** | Auth caches (account status, staff permissions, PG features, admin entitlements) were plain Maps that **never evicted**, so they grew with every distinct user on a long-lived server. | 🟢 `TtlCache` with a hard size cap. |
| **S12** | Retention cleanup had no time budget and could delete up to about 25k docs in a night, **more than Spark's 20k deletes/day**, starving the app. | 🟢 Time-budgeted, resumable, and capped at `CLEANUP_DAILY_DELETE_BUDGET` = 8k deletes a day; a backlog finishes over the next nights. |
| **S13** | When Spark's daily quota runs out, Firestore returns `RESOURCE_EXHAUSTED`: every API call became a generic 500, and the error logger then tried another write that also failed. | 🟢 `withErrorHandler` answers **503 "PGPass is very busy right now. Your data is safe — please try again in a little while."** with `Retry-After`, and logs to the console only. Quota resets at midnight Pacific (≈ 13:30 IST). |
| **H1** | **Hard deletes of business data** (owner's rule: soft delete everywhere): resident photo delete (incl. payment proofs; the function existed but wasn't wired to any route), PG gallery photo delete, and UTR ledger entry deleted when a claim is rejected. | 🟢 All three are now **soft**: photos get `deletedAt`/`deletedBy` (gallery: `removed: true`) and the record + file are kept and only hidden. A rejected UTR is `releasedAt` + reason, and a later claim of it keeps the old one in `history`. `tests/unit/scaleAudit.test.ts` |
| **F1** | **No room / bed transfer.** Moving a resident from 101 to 204 (the commonest PG change) meant move-out + re-add, which **broke their linked account, pass link, deposit and bill history**. | 🟢 **Move bed** in the bed drawer → `POST /api/tenants/[id]/transfer` (owner or staff with Residents permission). One transaction frees the old bed, takes a vacant one (any of the owner's PGs) and keeps the same stay. Future unpaid bills follow the new room and rent; this month's bill and older bills stay as history. Every move is kept in `transferHistory` + `audit_logs`. `tests/unit/bedTransfer.test.ts`, `e2e/zzz-bed-transfer.spec.ts` |

### What the crons still delete, and why (owner asked, 8 Dec 2026)

Business data is never hard-deleted. The nightly cleanup removes only:

| Deleted | Why it is not "data" / why it must go |
|---|---|
| Rate-limit counters, PIN lockouts, idempotency keys, job progress markers (`job_runs` > 45 days) | Short-lived technical counters. This is what Firestore TTL would do, but TTL needs billing. Keeping them forever only eats Spark's writes and 1 GiB. |
| Resident pass tokens 30 days after they expired | Dead credentials: keeping them is a security risk, not an asset. |
| Diagnostic `system_logs` older than 90 days | Debug noise, not records. **`audit_logs` (every money/account action) is never deleted.** |
| A resident record + their private photos **365 days after the owner removed them** | Owner decision of 5 Dec 2026 and the DPDP Act: personal data must be erased once its purpose and retention period end. Rent, deposit and expense records are kept. 🟡 *Can be switched off if the owner prefers; legally riskier.* |

Also kept as-is: an owner's *previous* profile-picture file is replaced on B2 when they upload a
new one, and dead push-notification device tokens are pruned (device addresses, not data).

---

## 2. How far the free plan goes (honest numbers)

The code is now efficient and degrades safely, but **Spark's daily quota is a fixed ceiling set by
Google, not by the code**. Rough read costs per day:

| Activity | Reads (approx.) |
|---|---|
| Owner opens Home / Rooms & Beds, 30-bed PG (first open of the day; the browser cache and listener resume make re-opens cheap) | ~100–200 |
| Resident opens their app | ~10–20 |
| Nightly jobs (billing incremental + metrics + rolling backup + cleanup) | capped at ~30k on big nights, a few hundred on small |

**Estimate:** Spark comfortably serves **roughly 50–150 actively used PGs (≈ 2,000–5,000 residents)**
per day, depending on how often owners open the app. Beyond that the quota runs out mid-day: users
see the "very busy, data is safe" message until 13:30 IST, and **nothing is lost**. This is
the point to move to a paid plan, once owners are paying (AGENTS.md §8). Watch the daily
read/write graphs in Firebase Console → Usage. Lakhs of residents are **not** possible on Spark
with any code.

**After revenue (not now):** Blaze pay-as-you-go (same code, no rewrite; estimate the bill with Firebase's pricing
calculator from the Usage graphs at that time), Firestore managed daily backups + PITR,
and a Vercel plan that allows commercial use. Vercel's Hobby (free) terms are for non-commercial
projects; check them before charging owners.

## 3. Real-world flows checked for gaps — built the same day (owner: "build the roadmap")

| Feature | Result |
|---|---|
| **Rent revision** (new rent from a month) | 🟢 Bed drawer → **Change rent**: this month or up to 12 ahead; unpaid bills from then on follow (only the rent line — utility shares kept), paid months untouched; future start = `scheduledRent` used by the nightly job; `rentHistory` + audit log. `tests/unit/rentPlans.test.ts` |
| **Advance rent** (several months at once) | 🟢 Bed drawer → **Advance rent**: 1–12 months, each a PAID bill with its own receipt (one transaction, all or nothing); skips paid months, refuses a month awaiting verification; move-out reports advance months to refund. |
| **Self-serve account deletion (DPDP)** | 🟢 Resident: "Delete my account" — soft (login disabled, signed out everywhere, 30-day restore), PG records untouched, PG notified. Owner: "Close my PG account" request to the admin (withdrawable). `tests/unit/accountDeletion.test.ts` |
| **Mess menu** | 🟢 Owner edits a weekly menu per PG on Notices; residents see "Today's menu". 1 read per view. `tests/unit/messMenu.test.ts` |
| **PG house rules & terms** (owner asked, same day) | 🟢 Per-PG rules in Settings: timings (gate, visitors, quiet hours), 21 default rules (common ones pre-ticked), own rules; versioned. Residents must accept before a join request; current residents accept in app / pass page, again after every change; owner sees status per resident. `tests/unit/houseRules.test.ts`, `e2e/zzz-house-rules.spec.ts` |
| Bug found while building | 🟢 Bed transfer replaced a future bill's line items with rent only, dropping utility shares → now only the rent line changes (`withBaseRent`). |
| Police-verification record | ⚪ Not needed (owner, 8 Dec 2026) |
| Attendance / curfew register | ⚪ Not built: a write per resident per day would use most of Spark's 20k writes/day |
| GST invoices | ⚪ Not built: residential PG rent is mostly GST-exempt for small PGs; revisit with paying owners |

## 4. Deploy notes for this release

- **Rules + indexes must be deployed:** `firebase deploy --only firestore:rules,firestore:indexes`
  (live window, `job_runs`, `mess_menus`, `house_rules`, 5 new indexes: owners plan/expiry, rent_records owner/period/status,
  3 for properties search). Wait for the indexes to build.
- **GitHub cron workflow changed:** each job is now called repeatedly until `done: true`.
  Needs `jq` (present on `ubuntu-latest`). Uses ≈ 1–15 min of Actions time a night (free tier).
- **First nights after deploy:** the search-keys backfill and the first full billing pass run
  automatically; check Admin → System Logs (category `cron`).

## 5. Verification (8 Dec 2026)

| Check | Result |
|---|---|
| `npm run typecheck` | ✅ 0 errors |
| `npm run lint` | ✅ 0 problems |
| `npm test` (unit) | ✅ 371 / 371 (50 files; 19 new tests in 3 new files) |
| `npm run test:rules:running` | ✅ 238 / 238 |
| `npm run mock:running` (service flows on the emulator) | ✅ 102 / 102 |
| `npm run test:e2e` | ✅ 52 / 52 (incl. new bed-transfer flow) |
| `npm run build` | ✅ |
