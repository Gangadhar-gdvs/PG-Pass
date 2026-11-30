# Mock harness

A fully **local** test harness that seeds realistic, real-time-based data into the
Firebase **emulators** and exercises every panel's flows end-to-end. It never
touches a real database — the seed hard-refuses to run unless
`FIRESTORE_EMULATOR_HOST` is set, and all writes go through the Admin SDK pointed
at `localhost:8080` (Firestore) / `localhost:9099` (Auth).

No mock/seed data lives in the app code — it's all here under `mock/`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run mock` | Boots a throwaway emulator, seeds, runs all panel flows, prints PASS/FAIL, tears down. |
| `npm run mock:running` | Same flows against an emulator you already started (`npm run emulators`). |
| `npm run mock:seed` | Seeds the emulator and prints login credentials for **manual** app testing. |
| `npm run mock:seed:running` | Seed against an already-running emulator. |

### Manual app testing (log in as the mock accounts)

```bash
npm run emulators           # terminal 1 — keep the emulator running
npm run mock:seed:running   # terminal 2 — seed it (prints credentials)
npm run dev                 # terminal 3 — app uses the emulator via .env.development
```

Then sign into each panel with the printed credentials (password is the same for
all mock accounts). The resident portal link + PIN are printed too.

## The scenario

- **1 super admin** — platform operator.
- **Owner A** (*Sunrise Coliving*) — fully populated: 4 beds (3 occupied + 1
  vacant), 3 residents, rent in every status (paid / verify / pending / overdue)
  plus last month, a staff warden, deposits, an open maintenance ticket, a
  notice, a visitor, a guest stay, an expense, a notification, and a pending
  subscription upgrade.
- **Owner B** (*Green Nest PG*) — a second, separate PG used purely to **prove
  isolation**: the flows assert Owner A can never read or mutate Owner B's data
  (403/404) and vice-versa.

All timestamps, rent periods, due dates, and overdue ages derive from the real
clock at seed time (see `data/time.ts`) — not frozen or random constants.

## Layout

```
mock/
  data/
    ids.ts        # stable uids / emails / phones / password / portal PIN
    time.ts       # real-time-based helpers (periods, due dates, ages)
    fixtures.ts   # the full scenario as faithful Firestore docs + auth users
  seed.ts         # emulator-guarded seeder (clear → auth users → firestore)
  seed.spec.ts    # `mock:seed` entrypoint (prints credentials)
  flows/
    _harness.ts         # re-seed before each file + expectStatus(fn, 403) helper
    owner.flow.test.ts     # owner CRUD + rent lifecycle + isolation
    resident.flow.test.ts  # my-tenancies scoping + portal PIN + payment claim
    admin.flow.test.ts     # platform overview + subscription + suspend + admin mgmt
```

Config: `vitest.mock.config.ts` (stubs `server-only`, forces emulator env). Kept
out of `npm test` because it needs the emulators.

## Coverage matrix (101 tests across 12 files)

| File | Domain | What it exercises |
| --- | --- | --- |
| `owner.flow` | Owner core | beds/tenants/rent read scoping, summary, defaulters; rent confirm/reverse/partial; tenant add→moveout; deposits/maintenance/notices; **A↔B isolation** |
| `utilities.flow` | Utilities billing | preview, create, apply (charges rent line items), void (reversal), duplicate dedup (409), void-then-apply (409), room-scope validation, isolation |
| `staff.flow` | Staff + perms | list, default perms, invite, **plan quota (maxStaff)**, permission grant takes effect, suspend/reactivate, revoke + history, isolation |
| `billing.flow` | Billing + quotas | server-computed Pro/Growth pricing, un-purchasable plan (400), bed create, duplicate bed (409), **maxBeds quota (403)** |
| `operations.flow` | Day-to-day ops | guests check-in/out, visitors log/checkout, tasks open→done→delete, expenses create/total/delete + validation, assets create/update/soft-delete — each with isolation |
| `tenants-deposits.flow` | Tenant edges | bed-occupied (409), cross-owner bed (403), soft-delete + restore, moveout w/ deductions+refund, over-settle guard (400), double-moveout (400), deposit ledger types, **idempotency**, isolation |
| `rent-edges.flow` | Rent edges | createRentRecord + dedup (409) + cross-owner (403), rejectClaim verify-only (400), bulk confirm, receipt sequencing, recordReminded stamp |
| `resident-portal.flow` | Resident + portal | register/link by phone + validation, enriched tenancies, export, raise issue from portal, **PIN brute-force lockout (429)**, discovery search, join-request round trip |
| `admin.flow` | Admin core | platform overview spans all owners, subscription approve, suspend/reactivate owner (+claim), create/suspend staff admin, self-status guard (400) |
| `admin-tabs.flow` | Admin tabs | support chat + unread, per-PG feature flags, reviews moderation (feature-gated → hide), staff-admin permission scoping, super holds all |
| `notifications-notices-reviews.flow` | Comms | in-app notif create/unread/markRead/markAllRead + **recipient scoping**, notice viewer audience/room scoping + soft-delete, staff rating (feature-gated) |
| `seed.spec` | Manual seed | populates the emulator + prints credentials |

### UI layer — covered by Playwright (`npm run test:e2e`, the `e2e/` suite — 45 tests)
The service flows here don't render UI. The visual/browser layer is covered by the
Playwright suite, which now exercises EVERY owner tab, all resident pages, the
landing/portal flows, and all admin tabs:
- `landing.spec.ts` — first-visit landing vs returning-visitor `/login` redirect (`pgp_seen`), CTAs, `/?home`.
- `portal-payment.spec.ts` — unlock `/t/<token>` → submit UTR claim → Under Verification (+ persists).
- `resident-app.spec.ts` — resident sign-in, home onboarding, Discover search, notifications.
- `owner-inventory.spec.ts` — tenants directory + search; inventory asset create→edit→delete.
- `owner-money.spec.ts` — utilities bill create; billing plan/quotas; reports CSV section.
- `owner-ops.spec.ts` — tasks create; visitor log; guest check-in drawer; staff directory + invite.
- `owner-account.spec.ts` — analytics, profile, notifications render; settings save; support chat send.
- `admin-tabs.spec.ts` — every admin console tab (Dashboard, Upgrades, Support, Logs, Admins).
- Plus the existing owner-rent / owner-residents / owner-operations / admin / staff / role-gating / resident-portal specs.

All 18 owner tabs, the resident app + portal, the landing page, and all 5 admin
tabs now have at least render + primary-action coverage; the higher-traffic tabs
(rent, tenants, utilities, inventory, maintenance, notices, expenses, tasks,
visitors, staff, billing) have full create/edit/delete browser flows.

### Still NOT covered anywhere (genuine gaps)
Gmail OAuth callback, B2/photo presigning against a live store, PWA install/offline
prompts, and cron jobs (backup/cleanup/metrics) — these need live external services
or a headful install context, so they remain manual-verification items.
