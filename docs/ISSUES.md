# PGPass — Issue & Bug Log

Running log of bugs, defects, and tech-debt found while working the project.
Nothing is left silently "as is" — every item lands here with a status so it
gets fixed deliberately. Update status as items are resolved.

Status legend: 🔴 open · 🟡 in progress · 🟢 fixed · ⚪ deferred (decision logged)

---

## Owner-reported issues (from README.md)

| # | Issue | Status | Notes |
|---|-------|--------|-------|
| 1 | Add-resident "assign" on Enter, no obvious button (mobile) | 🟢 fixed | Footer button no longer relies on the flaky cross-browser `type=submit form=` association — it calls the submit handler directly via `onClick` (Enter still works via form onSubmit). Applied to both `AddTenantModal` and `CheckInGuestModal`; also cleaned both files to 0 lint (set-state-in-effect, impure-clock→lazy initializer, `any`→`errorMessage`) and added a `min={today}` guard on guest check-in. |
| 2 | After adding resident: no record-amount-paid / checkout option | 🟢 fixed | Auto-open bed-detail drawer after add; drawer resolves live bed so tenant/rent populate. `app/(owner)/dashboard/page.tsx` |
| 3 | Free-tier 20-bed limit not enforced; more beds still creatable | 🟢 fixed | Removed first-setup grace + write-back; plan limit is a hard cap. `lib/server/services/beds.service.ts`. Test: `tests/unit/bedQuota.test.ts`. **Decision: hard-cap, no grace.** |
| 4 | Portal link shows `/t/undefined`; copy fails; PIN always invalid | 🟢 fixed | Persist raw token on tenant doc; align portalUrl to `/t/<token>`; clipboard fallback. `tenants.service.ts`, `dashboard/page.tsx`. Test: `tests/unit/portalPin.test.ts` |
| 5 | Tabs sometimes don't open / UI stuck | 🟢 fixed | Added optimistic navigation feedback to the bottom tab bar: the tapped tab highlights IMMEDIATELY (before the route commits) so on a slow network the owner sees the tap registered and doesn't repeat-tap thinking it's stuck. Pending highlight cleared via the render-time "adjust state while rendering" pattern (no setState-in-effect). `components/ui/bottom-tab-bar.tsx` — 0 lint problems. |
| 6 | Want profile icon top-right (with avatar upload) | 🟢 fixed | New sticky mobile top bar (`components/owner/OwnerTopBar.tsx`): PG name left, profile avatar button right → opens a profile sheet (identity + property switch + sign out). Avatar-image upload deferred as a follow-up (noted below). |
| 7 | Stats/analytics tab: "Couldn't load analytics" | 🟢 fixed | Isolated non-core sub-queries (defaulters/expenses) with `.catch` so a missing-index/failure degrades to zeros instead of blanking the whole page; client now surfaces the server `requestId` as a support reference. Also fixed the file's set-state-in-effect. Files: `analytics.service.ts`, `analytics/page.tsx`. Test: `analyticsMath.test.ts` (current-row-always-defined guard). Analytics page now 0 lint problems. |
| 8 | Support page scrolls whole page; want chat-only scroll, dates, ticks | 🟢 fixed | Full-bleed mobile layout (edge-to-edge, fixed height between top bar + tab bar, only the message list scrolls); added Today/Yesterday/date separators, per-message timestamps, and sent (✓) / seen (✓✓, derived honestly from the other side replying later) ticks. Admin panel inherits the same via shared `SupportChat`. Files: `SupportChat.tsx`, `support/page.tsx`. Both now 0 lint problems. |
| 9 | Headers not sticky across pages | 🟢 fixed | Added a sticky (`sticky top-0 z-30`) mobile app top bar in the shell so the header stays fixed on scroll. Per-page sub-headers intentionally left scrolling beneath it (standard app pattern; avoids per-page layout fragility). |
| 10 | Multiple-properties UI at top — poor UX/placement | 🟢 fixed | Property switcher moved out of the awkward above-content slot into the profile sheet opened from the top bar; PG name + chevron in the bar signals multi-property. Desktop sidebar switcher unchanged. |
| 11 | Beds date arrows show SAME data for all dates; want calendar picker | 🟢 fixed | Root cause: cards derived paid status from `bed.status \|\| record` — bed status is month-agnostic so every month looked identical. Now payment status comes ONLY from the selected month's record + distinct "No bill" state. Added native `<input type="month">` calendar picker on the month label. Files: `BedCard.tsx`, `BedGrid.tsx`, `RoomCard.tsx`, `dashboard/page.tsx`. Test: `tests/unit/bedPeriodStatus.test.ts` |

---

## Tech debt / defects found during work

### CI & lint
- 🟢 **Lint debt CLEARED — 328 → 0. CI lint gate is GREEN** (`npm run lint`
  exits 0). Fixed properly in batches, no blanket suppressions. All four gates
  pass: lint 0 · typecheck 0 · 63 tests · build ✓. What was done:
  - 🟢 `no-explicit-any` (196→0) — `types/index.ts` timestamps use a shared
    `FirestoreTimestamp`/`Timestampish` type + `tsToDate`/`tsToMillis` helpers in
    `lib/utils`; services/components use real domain types; `catch` → `unknown` +
    `errorMessage`; API wrappers made generic over their context.
  - 🟢 `no-unused-vars` (94→0) — dead imports/vars removed; eslint config honours
    `^_` prefix for intentionally-unused args (`eslint.config.mjs`).
  - 🟢 `react-hooks/*` (28→0) — set-state-in-effect deferred via `queueMicrotask`
    / render-time adjust; hooks (useBeds/useTenants/useOwner/useAuth) fixed;
    `H` helper in AdminPgManage hoisted to module scope (static-components);
    IdleLogout ref writes moved into effects; admin `loadPlatformData` hoisted to
    a `useCallback` (use-before-declare + exhaustive-deps); scoped, justified
    disables only where re-running would change behavior.
  - 🟢 `no-unescaped-entities`, `no-img-element`, `no-location-assign-*`,
    `ban-ts-comment`: 0.
  - A handful of scoped `eslint-disable-next-line` remain ONLY where the rule
    would otherwise force a behavior change (mount-once effects, dynamic remote
    `<img>`), each with a one-line reason — these are intentional, not debt.

### Files already cleaned (0 lint problems)
- 🟢 `app/(owner)/dashboard/page.tsx` — fixed 10 errors + 6 warnings:
  7× `catch (e: any)` → `catch (e: unknown)` + new `errorMessage()` helper;
  `window as any` → narrowed `Window &` type; 2× `set-state-in-effect`
  (removed redundant `setRentError(false)`; deferred mount `reloadOwner` via
  `queueMicrotask`); removed 5 unused imports; justified `<img>` disable for
  B2 presigned proof screenshot.
- 🟢 `lib/utils.ts` — added `errorMessage(e: unknown, fallback)` helper.

---

## Adversarial review findings (post-fix audit) — all addressed
- 🟢 **C1 (CRITICAL regression):** rent records link to a RESIDENT
  (`${tenantId}_${period}`, store `tenantId`, NOT a reliable `bedId`). The #11
  fix keyed the record map by `bedId` → matched nothing → every occupied bed
  read "No bill" and Mark-Paid/partial/verify controls vanished. **Fixed**:
  resolve bed→record via `bed.tenantId` everywhere — `BedGrid`, `RoomCard`,
  `BedCard`, dashboard `activeRecord`, and also the pre-existing same-bug sites
  `StatsBar` + `WhatsAppReminderModal`. Test: `bedPeriodStatus.test.ts` (join-key).
- 🟢 **M1:** analytics degraded `defaulters`/`expenses` to 0 silently (looked
  "healthy"). **Fixed**: service returns `degraded:{aging?,expenses?}` (null
  sentinel distinguishes failure from genuine zero); page shows an inline amber
  warning.
- 🟢 **M2:** guest beds counted under the "Pending Rent" filter + stats. **Fixed**:
  guests excluded from rent paid/pending/verify in `BedGrid`, `StatsBar`,
  `WhatsAppReminderModal`.
- 🟢 **Bonus (money accuracy):** fallback `StatsBar` now sums the rent record's
  real `amountPaidPaise`/`amountDuePaise` (honouring partial payments + prorating)
  instead of a flat `bed.monthlyRent`, so collected/pending totals are correct
  even before the server summary lands.
- 🟢 **M3:** month picker capped at current but the "next" arrow allowed future
  months. **Fixed**: next arrow disabled at current period (matches picker `max`).
- 🟢 **M4:** support mobile height ignored the bottom safe-area inset. **Fixed**:
  `calc(... - env(safe-area-inset-bottom))`.
- ⚪ **C2 (accepted):** raw portal token now stored plaintext on the tenant doc
  and visible in owner/staff tenant DTOs. Confirmed NOT leaked to residents/public
  (resident/discover DTOs hand-omit it; `firestore.rules` restricts `tenants`
  reads to owner/staff/admin). Portal is still PIN+lockout gated. Accepted as the
  convenience-link trade-off, consistent with the existing staff `manage_tenants`
  role. Revisit only if staff should not see resident portal links.

## UI redesign v4 — "Lavender Glass 3D", strict match to the 4 reference screens (27 Nov 2026)
Supersedes the v3 notes below (v3 kept per-panel teal/indigo accents and only restyled
headline cards). Spec: `docs/design-system.md`.
- 🟢 **Reference assets** — the 3D icons (39) and scene illustrations (7) were extracted
  from `docs/screenshots/*.png` with transparent/feathered edges into `public/brand/`;
  logo redrawn as SVG (`components/brand/Logo.tsx`, `public/icon.svg`).
- 🟢 **One theme for Admin / Owner / Resident** — tokens sampled from the refs in
  `app/globals.css` (`@theme` + `@layer components`); Plus Jakarta Sans; slate/gray/amber
  scales remapped so legacy classes land on-palette; 1,247 hard-coded hex colours
  codemodded to tokens.
- 🟢 **Every screen restyled** — all owner pages + modals/wizard, admin console + login,
  resident home/tenancy/discover, token portal, auth, landing, legal, idle-logout; new
  styled `app/not-found.tsx` + `app/error.tsx` (error boundary reports via the client logger).
- 🟢 **Fixed: drawers/dialogs anchored to the content column** — the shell's
  `animate-fade-up` used fill-mode `both`, leaving `transform` on the wrapper, which made it
  the containing block for `position: fixed` children. Now `backwards` (globals.css).
  Verified: bed drawer stays on the viewport after scrolling 2,600px.
- 🟢 **Fixed: ProofUploader "Upload Different Screenshot" submitted the UTR claim form**
  (button had no `type`). Now `type="button"`.
- 🟢 **Fixed: admin resident table "Monthly Rent" never sorted** — column key `rent` is not
  a Tenant field; now `monthlyRent`.
- 🟢 **Fixed: DataTable mobile rows were `<button disabled>` wrapping links/buttons**
  (invalid nesting, swallowed taps) → `div role="button"` with keyboard support.
- ✅ Gates: typecheck 0 · lint 0 · 86 tests · build ✓. All 24 routes screenshotted at 390px
  (and key ones at 1280px) against a seeded emulator: no horizontal overflow, no console errors.

### Owner feedback round (27 Nov 2026) — navigation & mobile fit
- 🟢 **Top bar only on Home.** The shared logo bar is gone from inner pages; the dashboard bar now has
  the PG switcher (inline dropdown, no bottom sheet) on the left and the avatar on the right, which
  opens the new **`/profile`** page (identity + photo, live bed stats, PG details, rent rules, plan,
  properties with switching, edit + sign out). Sidebar identity block and the More sheet link to it too.
- 🟢 **Every page has its own sticky header.** `PageHeader` is now a pinned frosted bar (verified: stays
  at the top after scrolling 900px). Root cause it didn't work before: shells used
  `overflow-x-hidden`, which turns `<main>` into a scroll container and breaks `position: sticky` —
  now `overflow-x-clip`. Resident tenancy page got a sticky header with a back button.
- 🟢 **Bottom bar gap + overflowing centre button.** Root cause of the gap: no `viewportFit: 'cover'`,
  so `env(safe-area-inset-bottom)` was always 0 and the page stopped short of the home indicator. Bar is
  now solid, fills to the edge, and the 56px centre button sits inside the bar (also on the admin
  console's own bottom nav).
- 🟢 **Sign-in screens scrolled on phones.** Owner/staff, resident and admin logins now fit one screen
  with no scrolling — measured at 390×664 and 360×640 (button visible, page height = screen height).

### Bugs found during the redesign QA (not UI — logged, not changed)
- 🟢 **Fixed:** `/tenants` + bed drawer read `tenant.depositPaid`, server writes `depositPaidPaise` → deposits showed ₹0
  (the drawer fell back to showing the monthly rent as the deposit). New `depositPaidRupees()` in `lib/utils`
  (paise first, legacy rupee field as fallback); drawer shows "of ₹X agreed" when short of `securityDepositPaise`;
  Residents deposit column now sorts on `depositPaidPaise`.
- 🟢 **Fixed:** `/billing` **and `/staff`** read `profile.planTier`, server writes `plan` → a Pro owner saw "Free Plan"
  and "Staff delegation is locked on Free tier". New `ownerPlanTier()` in `lib/utils` (`plan`, legacy `planTier` alias, Free fallback).
- 🟢 **Fixed:** `/admin` resident list/table showed `tenant.monthlyRent`, which tenant creation never writes → ₹0/month.
  Rent is now taken from the tenant's bed (already loaded); "Default rent" (also never written on owners) falls back
  to the PG's bed rent range. The "Monthly Rent" column sorts correctly.
- 🟢 **Fixed: admin console sign-in always failed** — the `/admin` form POSTed `{ idToken }` without `mode`, which
  `/api/auth/session` treats as a background refresh and rejects when the browser has no session id
  ("No active session to refresh"). Now sends `mode: 'login'` (admins are exempt from single-session, so no takeover prompt).
- ✅ Tests: `tests/unit/ownerFieldReaders.test.ts` (9). Verified in the browser against a seeded emulator
  (Pro owner, deposits in paise): Deposits Held ₹22,000, Pro plan shown, staff unlocked, drawer "₹5,000 of ₹7,500 agreed",
  admin rents ₹7,500–₹11,000 per bed, admin form sign-in succeeds.
- 🟢 **Fixed:** `lib/config.ts isConfigured()` returned false for the documented emulator project id
  `pgpass-demo`, disabling every client listener locally. Emulator mode (`NEXT_PUBLIC_USE_EMULATORS=true`)
  now always counts as configured.
- 🟢 **Fixed:** local emulator writes failed with "Could not load the default credentials" — the Admin
  SDK's `preferRest` transport demands Google ADC even against the emulator. `preferRest` is now only
  enabled for real Firebase (`lib/server/firebase-admin.ts`). Root cause proven in isolation
  (emulator, no credentials: REST fails, gRPC works); no dummy key needed any more.
- 🟢 **Fixed:** guest beds showed "Due" + the WhatsApp reminder (RoomCard) and Remind/Mark-Paid
  (BedCard). Guests are billed via guest stays: both now show a "Guest" badge and no rent actions;
  rent actions only appear when a bill exists for the month.
- 🟢 **Fixed (found while fixing the above): "Mark Paid" on a bed with no rent record showed a false
  "Bed X marked as Paid" success** and flipped the drawer to Paid without saving anything. It now
  tells the owner there's no bill this month (dashboard `handleMarkPaid`).
- 🟢 **Fixed:** bed tiles/rows are now keyboard-operable (`role="button"`, focusable, Enter/Space,
  descriptive aria-label, focus ring; inner buttons don't double-trigger). Verified: Tab + Enter opens the drawer.
- 🟢 **Fixed:** BankCsvReconciler drop zone now accepts dragged CSV files (drag-over highlight + hint);
  picker and drop share one `processFile`; re-picking the same file works. Verified with a real drop event.
- 🟢 **Fixed:** "copied" toasts showed even when copying failed — not just WhatsAppReminderModal but also
  the Residents portal link, staff setup link, admin resident link and the resident's UPI-ID copy. All now
  use `copyText()` (`lib/client/clipboard.ts`: awaited Clipboard API + execCommand fallback) and only
  confirm on success.
- 🟢 **Fixed:** `PropertySetupWizard` ignored `onCancel`, so an owner who opened "Room Setup" could not
  leave without finishing. It now shows "Cancel setup" (hero) + "Cancel" (step 1) when re-opened.
- 🟢 **Fixed:** every native browser dialog replaced with the styled `ConfirmDialog` via a new
  promise-based `useConfirm()` hook — staff revoke, PG photo delete, admin revoke-staff, admin
  suspend/reactivate account, and the single-session "log in here?" takeover on owner + resident login.
  No `window.confirm/alert/prompt` remain in the app.
- 🟢 **Fixed:** Settings saved a fake placeholder phone (`9876543210`) when the owner had none, and had no
  phone field at all. Now a validated `PhoneInput` field; nothing fake is ever persisted.
- 🟢 **Fixed:** Expenses "This Month" total stayed stale after deleting an expense (server total now
  re-synced quietly after delete).
- 🟢 **Fixed:** resident ProofUploader drop zone was click-only — now keyboard-operable (Enter/Space;
  doesn't submit the surrounding claim form). Upload progress uses the brand colour.
- 🟢 **Fixed:** avatar initials showed "+O" for owners without a name/phone (`+91 Owner`); initials now
  ignore non-letter tokens and the shell prefers the signed-in user's display name.

## UI redesign v3 (superseded by v4 above — match design-ref screenshots: violet gradients, 3D depth, soft/clean)
- 🟢 **Design foundation** — `app/globals.css` v3 tokens: lavender canvas, violet
  accent, pastel tint palette, layered soft "3D" shadows, `.hero-gradient`,
  `.tint-card`, `.icon-chip`, bigger radii. Per-panel accents kept (owner violet /
  resident teal / admin indigo) over one shared canvas + depth.
- 🟢 **Reusable kit** — `components/ui/dashboard-kit.tsx`: `HeroHeader`, `StatTile`,
  `QuickActionGrid`, `DonutChart`, `SectionHeader`, `ActivityRow`. All panels draw
  from these so the look is consistent by construction.
- 🟢 **Owner dashboard** — gradient `HeroHeader` greeting band (full-bleed on
  mobile) + `StatsBar` rebuilt with a donut occupancy chart + pastel collected/
  pending `StatTile`s (replaces the old 4-bento/progress-bar layout).
- 🟢 **Resident home + admin dashboard** — gradient hero greeting; admin platform
  metrics now pastel `StatTile`s (violet/sky/mint/peach); amber→accent across admin.
- 🟢 **Shared primitives** — `card` (rounder, softer shadow), `input` (rounder,
  accent focus), `button` (already accent-pill) updated, so every page lifts.
- 🟢 **All panel pages refreshed** — owner (dashboard, billing, expenses, staff,
  settings, maintenance, guests, tenants, analytics, support), resident (home,
  tenancy, discover, login), admin, auth login, and the public landing. Brand
  amber → `var(--accent)` everywhere; genuine STATUS amber (due/pending/overdue/
  aging/ratings) deliberately kept. Done by parallel agents with status-amber
  guardrails; each verified tsc 0 + lint 0.
- 🟢 **Verified live** — set up `.env.development` + Firebase emulators (Auth/
  Firestore) + dev server; confirmed landing (violet) and admin login (indigo)
  render the new design correctly, per-panel theming works, no compile/runtime
  errors. Authenticated dashboard interiors need seeded data to screenshot — the
  user will do the final visual review with their own data.
- Final gate after redesign: **lint 0 · typecheck 0 · 63 tests · build ✓.**

### Responsive recheck (mobile + tablet + desktop)
- 🟢 **Fixed:** owner dashboard hero had `lg:-mx-8` which re-broke it out of the
  layout past the `md:mx-0` reset → removed, so it's full-bleed on mobile only
  and inline on the md+ sidebar layout.
- 🟢 **Fixed:** resident home hero reset at `md` but the resident layout is a
  phone-column at every width → now `-mx-4 -mt-3` (full-bleed across breakpoints).
- 🟢 **Fixed:** StatsBar donut sized down to 112px + `shrink-0` so the Overview
  card doesn't squeeze the info column on 320px screens.
- 🟢 **Verified no horizontal overflow at 320px** (landing + login): docW==winW,
  zero over-wide elements. Desktop (1280) landing + split-panel login look correct.
- 🟢 Grids are responsive: admin StatTiles `grid-cols-2 sm:grid-cols-4`; StatsBar
  tiles `grid-cols-2`; quick-actions `grid-cols-3`; bed-grid filter bar keeps
  `overflow-x-auto`.
- 🟢 *(Superseded by v4: all authenticated routes were screenshotted against seeded emulators.)*
  ~~**Authenticated dashboard interiors (owner/resident/admin) not screenshotted**~~
  — the local Firestore emulator's gRPC transport won't load default credentials
  for the session-write path (a known emulator/`preferRest` quirk, NOT a prod bug;
  prod has real creds). Those pages compile/typecheck/lint clean and use the same
  responsive kit, but the user should eyeball them once logged in with real data.

## Architecture decisions — auth / deploy / admin tiers

**Context:** requirement is — shared login for Owner/Staff/Resident, separate Admin
login+URL; one super-admin plus multiple sub-admins whose access is managed by the
super-admin; ONE backend for mobile/website/admin.

- ✅ **Shared login, role-based (keep as-is):** one Firebase Auth project + one
  `app/api/**` backend. Entry points stay split: `/login` (owner+staff),
  `/resident/login` (residents), `/admin` (admins). Role resolved server-side from
  custom claims. Do NOT fork auth or backend. Mobile is the PWA of the same app.
- 🟢 **Separate URLs = env-driven hostname routing (BUILT).** `proxy.ts`
  (Next 16 middleware) reads `ADMIN_HOST`:
  - On the admin host → rewrites `/` to `/admin` (URL bar stays clean, no `/admin`
    shown); `/admin` on the MAIN host redirects to `/login` (admin blocked there).
  - `ADMIN_HOST` UNSET → single-host path-based `/admin` (local dev + combined deploy).
  - **No custom domain yet (user is on *.vercel.app):** two ways to get a separate
    admin URL — (A) deploy the SAME repo as a 2nd Vercel project with
    `ADMIN_HOST=<that-project>.vercel.app` → its root opens admin login; or (B)
    keep `/admin` for now and set `ADMIN_HOST=admin.yourdomain.com` later (zero code
    change). Documented in `.env.production.example`.
- 🟢 **Root flow (BUILT):** first-ever visit to `/` → landing (+ sets `pgp_seen`
  cookie, 1yr); returning visitor → redirect to `/login` (which role-routes an
  existing session to the right dashboard). Verified live: 1st=200+cookie, 2nd=307→/login.
- 🟢 **Tiered admin permissions — BUILT.** Super admin (full access + the only
  one who manages admins) + staff admins scoped to granted permissions. Shipped:
  - `ADMIN_ROLE` (super/staff) + `ADMIN_PERMISSIONS` (platform.view, pg.manage,
    subscriptions.manage, support.manage, reviews.moderate, logs.view,
    admins.manage) in `lib/constants/permissions.ts`.
  - `admin_users` collection (server-only in `firestore.rules`) + entitlement
    reads/cache in `entitlements.ts` (`getAdminEntitlements`, `adminHasPermission`,
    `isSuperAdmin`). **Legacy `admin:true`-without-doc = super by default** (no
    existing admin loses access); bootstrap + claims route now write a `super` doc.
  - `withAuth({ adminPermission })` enforces per-route; suspended admins blocked;
    super bypasses. All 12 gates across 9 admin routes set (platform.view / pg.manage
    / subscriptions.manage / support.manage / reviews.moderate / logs.view).
  - `adminUsers.service.ts` + `/api/admin/admins` (+ `[adminUid]`): super-only
    create/list/set-permissions/suspend-reactivate. `/api/admin/me` returns the
    caller's tier+perms. Suspend drops the claim + revokes tokens immediately.
  - Admin console: tabs gated by permission; super-only **Admins** tab with the
    create-admin form + per-admin permission toggles + suspend/reactivate
    (`components/admin/AdminUsersPanel.tsx`). Admin tab accent fixed amber→indigo.
  - Gate: lint 0 · typecheck 0 · 63 tests · build ✓.
  - **Deploy note:** when subdomains go live, `admin.pgpass.com` serves this same
    `/admin` console from the one backend (see URL decision above).

## Blueprint roadmap progress (Phase 3 → 4 → 5, in order)
- 🟢 **Phase 3a — Notices (BUILT).** Owner publishes notices (audience all/
  residents/staff, pin, optional room scope, expiry) → `notices.service` +
  `/api/notices` (+`[id]`, + resident viewer route). Owner Notices page (new nav
  entry) + residents see notices on their tenancy page. Server-only Firestore
  rule + index added.
- 🟢 **Phase 3b — Owner Gmail OAuth + one-button auto rent reminders (BUILT).**
  Owner connects their OWN Gmail (OAuth `gmail.send`, no SDK — raw fetch); refresh
  token stored AES-256-GCM encrypted (`SECRETS_ENCRYPTION_KEY`). One dashboard
  button emails all unpaid residents' rent reminders directly from the owner's
  inbox (Gmail API) — no manual Gmail. Graceful: feature hidden unless
  `GOOGLE_CLIENT_ID/SECRET/SECRETS_ENCRYPTION_KEY` set; falls back to the WhatsApp
  flow; residents without an email are skipped + reported. Files:
  `gmail.service.ts`, `security/secrets.ts`, `/api/owners/gmail/*` (connect/
  callback/status/disconnect), `/api/rent/send-reminders`, `GmailConnectCard`
  (Settings), dashboard "Email from my Gmail" button. Env documented in
  `.env.production.example`. CSRF-protected OAuth (state cookie), invalid-grant →
  auto-disconnect + reconnect prompt.
  - **Owner setup (one-time, free):** Google Cloud → OAuth client (Web) + enable
    Gmail API + redirect URI `.../api/owners/gmail/callback`; set the 3 env vars.
- 🟢 **Phase 3c — staff tasks (BUILT).** Owner assigns tasks (optional assignee +
  due date); staff see tasks assigned to them or general; toggle done. `/tasks`
  page (shared nav, staff-visible). `tasks.service` + `/api/tasks` (+`[id]`).
  Reminder *scheduling* kept as the one-button Gmail send (user's explicit ask);
  full cron auto-send is a Phase-6 optional.
- 🟢 **Phase 4a — Reports + CSV exports (BUILT).** `/reports` page: monthly
  summary (residents/collected/pending/expenses/net) + CSV downloads (residents/
  rent/expenses). `reports.service` + `lib/server/export/csv.ts` with
  **formula-injection protection** (blueprint §14) + RFC-4180 escaping. Replaced
  the old UNSAFE client-side tenants CSV with the safe server endpoint. Test:
  `csvExport.test.ts` (4 tests).
- 🟢 **Phase 4b — Visitors log (BUILT).** Gate check-in/out, minimal data,
  "inside" count + one-tap checkout. `visitors.service` + `/api/visitors`
  (+`[id]/checkout`). `/visitors` page (staff-visible).
- 🟢 **Phase 4 remainder — utilities split + room inventory (BUILT).** `/utilities`
  (owner-only): bills per room/whole PG, meter readings, equal / days-stayed /
  custom split with exact largest-remainder paise rounding, live preview, 409 on
  duplicates, idempotent "apply to rent" (line items on `{tenantId}_{period}`),
  void with append-only reversal + audit log. `/inventory` (staff-visible, writes
  need `manage_beds`): per-room/common assets with append-only condition history.
  `utilities.service`, `assets.service`, pure `lib/utilitySplit.ts` +
  `lib/assets.ts`; rules + indexes added. Tests: `utilitySplit`, `utilitiesService`,
  `assets` (+53). Decision: a resident with no rent record for the bill's month
  (or a payment awaiting verification) is **skipped with a reason**, never given an
  invented rent bill; re-applying picks them up.
  - 🟢 **Fixed: cron generated next-month rent for moved-out residents.** `/api/cron/metrics`
    selected `tenants where deletedAt == null`, but move-out keeps `deletedAt` null (past residents
    stay listed) and only sets `moveOutDate` + vacates the bed — so moved-out residents were billed
    every month, priced from a bed that may now be someone else's. Now each tenant passes the pure
    `rentBillEligibility()` (`lib/rentEligibility.ts`): no bill if they moved out before the period
    starts, or their bed is vacant / assigned to another resident (covers legacy move-outs without a
    date). Skips are reported as `skippedNotResident`. Tests: `rentEligibility.test.ts` (5).
  - 🟢 **Fixed: portal unlock returned raw `lineItems`** (internal `kind`/`utilityBillId` reached
    residents). Now mapped to the `{ label, amountPaise }` DTO.
  - ⚪ **Utilities/inventory follow-ups (blueprint scope beyond the MVP, not defects):** bill evidence
    photo upload + resident dispute flow; asset issue/return movements + stock alerts; meter rollover
    maximum (the "reset" option assumes a new meter starting at 0).
- 🟢 **Phase 5 — hardening (DONE for the MVP).** Done:
  - **New security tests (+18):** `adminPermissions` (super/staff rule, admins.manage
    super-only, suspended blocked), `noticeVisibility` (cross-audience/room/expiry
    isolation), `secrets` (AES-GCM round-trip + tamper rejection), `csvExport`
    (injection safety). Total **81 unit tests**.
  - **Security self-review of all new routes:** every new API route has `withAuth`
    + ownerId scoping; services re-check `ownerId` on id-addressed mutations
    (notices/tasks/visitors). Gmail callback is state-cookie CSRF-protected.
  - 🟢 **Tenant-isolation integration tests (+5):** `tenantIsolation.test.ts` mocks
    `adminDb` and proves the service-layer `ownerId !== ownerId → 403` guards
    actually reject cross-tenant access (owner B can't delete owner A's notice,
    toggle their task, or check out their visitor; missing doc → 404). This tests
    the REAL enforcement (Admin SDK bypasses Firestore rules), not just the rules.
  - 🟢 **DPDP resident data-export (BUILT):** `GET /api/resident/export` returns
    ALL the resident's own data (profile + tenancies + rent/deposits/tickets) as a
    JSON download, strictly caller-scoped, rate-limited, no tokens/other-residents.
    "Download my data" button on the resident home (privacy control).
  - 🟢 **Firestore rules-unit tests — UNBLOCKED & BUILT.** `@firebase/rules-unit-testing@6` supports
    `firebase@13`. `tests/rules` (226 tests: every `match`, all client writes denied, owner/staff-permission/
    admin read matrix, revoked staff, owner B) + a mutation check. `npm run test:rules` / `test:rules:running`.
  - 🟢 **Restore procedure + RPO/RTO documented** in `docs/runbook.md` §3 (decrypt
    → separate project → import → verify → cut over; RPO≈24h, RTO≈hours). Flagged
    as not-yet-exercised end-to-end — must run on synthetic data before a real pilot.
  - 🟢 **Playwright E2E golden paths — BUILT** (`npm run test:e2e`, system Chrome, 20 tests: owner sign-in,
    add resident, mark paid, notices/maintenance, resident portal PIN, admin console, role gating, staff
    permissions). Green on repeated runs.
  - 🟢 **Restore drill — RUN** (`npm run restore:drill`; format v2 incl. Auth users): round trip verified field
    by field; timings in `docs/runbook.md` §3. A production-sized drill on real infra is still advised before
    a real pilot (noted in the runbook).
- Gate after Phase 3+4+5 (27 Nov 2026): lint 0 · typecheck 0 · **183 unit** · **226 rules** · **20 E2E** · build ✓.
  New server-only Firestore rules + indexes for notices/staff_tasks/visitors.

## Found by the new rules / E2E / restore-drill suites (27 Nov 2026)
App bugs
- 🟢 **R-A1 Admin console 401s right after sign-in** — *Root cause:* Firebase fires `onAuthStateChanged` inside
  `signInWithEmailAndPassword`, so the listener fetched `/api/admin/me` + `/overview` before `POST /api/auth/session`
  set the cookie. *Fix:* `app/admin/page.tsx` flags a form sign-in in a ref (read synchronously by the listener); the
  listener only shows the loading state and the form handler loads once, after the session exists (no double load).
  Regression: `e2e/admin.spec.ts` "…immediately after form sign-in (no reload)".
- 🟢 **R-A2 Admin directory search crashes the page** — *Root cause:* the filter called `.toLowerCase()` on
  `pgName`/`name`/`phone` that a pre-onboarding owner doc doesn't have, and the overview returned raw owner docs.
  *Fix:* `adminOverview.service` `toAdminOwner()` DTO (string defaults, `setupPending` flag, strips
  `currentSessionId`/`currentSessionDevice`/`gmail`); null-safe filter + "Setup pending" label in the console.
  Regression: `e2e/admin.spec.ts` "…survives an owner without a PG profile".
- 🟢 **R-A3 Server error messages dropped app-wide** — *Root cause:* clients read `data.message`; `withErrorHandler`
  returns `{ error, code, requestId }`. *Fix:* shared `apiErrorMessage(body, fallback)` / `readApiError(res, fallback)`
  in `lib/utils.ts` (`error` → `message` → fallback; strips validation field paths and session internals) used at
  every call site (portal PIN unlock, dashboard rent actions, AddTenantModal, staff, billing, settings, uploads,
  resident login, admin, …); constant `throw new Error('failed')` sites now surface the server message; the owner
  login shows session-endpoint errors (e.g. rate limit) instead of a generic one; `errorMessage()` turns browser
  "Failed to fetch" into a connection hint. Tests: `istAndApiErrors.test.ts`; e2e "portal shows the server error…".
- 🟢 **R-A4** "Open portal" → `/t/undefined` — *Fix:* residents page renders an inert, labelled "no pass link yet"
  control and a disabled Copy when `token` is missing; admin Copy URL is disabled too (dashboard drawer was
  already guarded).
- 🟢 **R-A5** UTC date defaults — *Fix:* `todayIST()` / `currentPeriodIST()` / `addDaysToIsoDate()` in `lib/utils.ts`
  (fixed +05:30, no DST) used for every date-input default (move-in, expense, guest check-in/out, move-out, reports
  month, task/tenancy "today", receipt date); `formatDateIN` formats stored `YYYY-MM-DD` without a time-zone shift.
- 🟢 **R-A6** UTC rent period on the server — *Fix:* `getCurrentPeriod()` is now IST; `createTenant`, the metrics cron
  (today + next period via `shiftPeriodBy`, which also fixes the 31-Jan `setMonth(+1)` → March skip), expenses,
  reports (+export), analytics, defaulters, send-reminders, resident export and the admin metrics lookup all use
  IST. (Backup route's date key left to the backup work.) Tests: IST boundary at 18:30 UTC incl. month/year rollover.
- 🟢 **R-A7 Login rate limit shared with background session refreshes.** *Root cause:* the limiter keyed only on
  route + IP, so every page's background `mode:'refresh'` POST spent the same 10/min budget as real sign-ins — a few
  tabs on shared PG Wi-Fi / carrier NAT could block sign-ins for a minute. *Fix (owner-approved):* `/api/auth/session`
  peeks the mode and uses two budgets — explicit logins keep the strict Firestore-backed 10/min per IP; refreshes get
  their own in-memory 60/min bucket (`withRateLimit({ bucket })`). Refresh still can't mint a session without a valid
  ID token + this device's session id. *Verified live:* 15 refreshes → no 429, sign-in then 200; 11th sign-in/min → 429.
- 🟢 **Staff menus show only what they can open (owner-approved).** Sidebar, bottom tabs, More + quick-action sheets
  and the dashboard's actions/links/reminder buttons are filtered by the staff member's permissions, resolved
  server-side in the owner layout (`session.permissions`). One access map, `lib/constants/navAccess.ts`
  (`STAFF_PAGE_ACCESS`), mirrors the API + rules gates; pages missing from it are hidden from staff (deny by
  default), and a unit test fails if a new owner page has no entry. Support is owner-only (staff can't post).
  `GET /api/guests` now also requires `manage_guests` (matching the rules). Restricted staff see "—" / "Hidden"
  instead of fake ₹0 / 0 figures. Tests: `navAccess.test.ts` (7) + E2E menu assertions for both staff profiles.
Firestore rules (from `tests/rules`)
- 🟢 **R-S1** `pg_reviews` was `get: if true`. Root cause: the rule exposed raw docs publicly. Fix: no client
  SDK code reads it, so `allow read, write: if false`; `/api/reviews` serves the filtered DTO (no hidden reviews, no uids).
- 🟢 **R-S2** `property_photos` public reads exposed owner/uploader uids. Fix: same — client reads denied; the
  gallery/discovery APIs already return a DTO without `ownerId`/`uploadedBy`.
- 🟢 **R-S3** Staff read everything their owner could. Root cause: `canReadOwnerScope` trusted the `role/ownerId`
  claims only. Fix: staff must also have a live `staff/{uid}` doc (same ownerId, accountStatus active) and hold a
  matching permission: tenants/rent_records/deposits → `manage_tenants|collect_rent`, movein_photos →
  `manage_tenants|manage_photos`, maintenance_tickets → `manage_maintenance`, expenses/utility_bills →
  `manage_expenses`, assets → `manage_beds`, guest_stays → `manage_guests`; beds/properties/staff_ratings/owners →
  any active staff; owner_notifications → owner+admin only. One extra billed read (the staff doc) per staff
  request; owners/admins unchanged. Still open at the API layer (not rules): GET `/api/tenants`, `/api/expenses`,
  `/api/deposits`, `/api/rent`, `/api/assets` check role only, not the staff permission.
- 🟢 **R-S4** Admin single-doc reads of `audit_logs` / `admin_notifications` / `support_flags` were denied. Root cause:
  `boundedList()` applied to `get`. Fix: `allow get: if isAdmin(); allow list: if isAdmin() && boundedList()`.
- 🟢 **R-S5** Revoked/suspended staff kept reading until their ID token refreshed. Fix: the rule checks the staff doc's
  `accountStatus` (and ownerId) on every request, so `revokeStaff`/suspend take effect immediately.
  Tests: `tests/rules` 226 (per-permission matrix for every owner-scoped collection, revoked/suspended/moved/doc-less
  staff, owner B, admin get vs list, reviews/photos denied); mutation check turns it red.
- 🟢 **R-S3b API side of the staff gap.** The rules fix didn't cover the API: `GET /api/tenants`, `/api/tenants/[id]`,
  `/api/rent`, `/api/rent/defaulters`, `/api/deposits/[tenantId]`, `/api/deposits/refunds` checked role only
  (`/api/tenants` includes the portal token); `/api/expenses` and `/api/assets(/[id])` likewise. *Fix:* new
  `anyPermission` option in `withAuth` (mirrors `isStaffWith` in the rules) — tenant/rent/deposit reads need
  `manage_tenants` or `collect_rent`, expenses `manage_expenses`, assets `manage_beds`. Owners/admins unchanged.
- 🟢 **R-S3c Misleading errors for limited staff.** Denied listeners were treated as outages: full-page "Couldn't load
  your dashboard… connection issue", "check your connection" on Residents, an empty ₹0 ledger on Expenses (403).
  *Fix:* permission-denied is distinguished — the dashboard renders with an info banner (bed inventory still
  visible); Residents and Expenses show "No access — ask the owner for the … permission".
- 🟢 **R-B1** Nightly backup covered 6 collections. Fix: `BACKUP_COLLECTIONS` = all 31 business collections +
  `support_threads/*/messages` (exported per parent, incl. parent-less threads); only rate_limits /
  idempotency_keys / portal_lockouts / system_logs are excluded, with reasons. A unit test scans `lib/server` +
  `app/api` for written collections and fails on any unclassified one.
- 🟢 **R-B2** Auth users weren't backed up. Fix: `auth-users` artifact (uid, email, phone, name, disabled, claims,
  providers, metadata, hash/salt when available); `importAuthUsers()` re-creates them. Passwords restore only with
  the project's hash parameters (not readable via Admin SDK) — runbook §3 step 3 says how to recover.
- 🟢 **R-B3** Key was padded/truncated, never validated. Fix: exactly 64 hex chars enforced; `lib/env.ts` logs a
  clear startup error, the cron refuses (500 + `error` event, key never logged); format code never pads.
- 🟢 **R-B4** `_id` field could hijack the doc id; route had its own copy of the format. Fix: route uses
  `lib/server/backup/format.ts` (format v2: header with version + count, `{path,data}` envelopes, typed values,
  manifest with sha256; v1 still decodable). `tests/unit/backupFormat.test.ts` (9) runs the real route; restore drill
  re-run (default, `--collections=all`, 20k-doc synthetic) — results in runbook §3.
- ⚪ Restores larger than the free tier's 20,000 writes/day can't finish in one day at ₹0 — needs a temporary paid
  upgrade (owner approval, AGENTS §8) or a multi-day restore. Documented in the runbook.

## Exploration pass — DRY / middle-layer / silent-failure (27 Nov 2026)
Full project exploration logged in `docs/EXPLORATION-FINDINGS.md`. Fixes landed so far:
- 🟢 **Fixed: onboarding wizard still persisted the fake phone `9876543210`.** The Settings fix (above)
  never covered `PropertySetupWizard` — it took `initialOwnerPhone` and, when the signed-in user had no
  phone (email signup), wrote the fake number as the owner's real phone. Now step 1 has a required,
  pre-filled, editable `PhoneInput`; validated `^[6-9]\d{9}$` before submit; dashboard no longer injects
  the fake fallback. `PropertySetupWizard.tsx`, `dashboard/page.tsx`.
- 🟢 **Built shared single-source-of-truth layers** (so "change once, reflects everywhere"):
  `lib/client/api.ts` (client API middle layer + interceptors), `hooks/useAsyncData.ts` (loader with
  real error + Retry — kills silent-failure empty pages), `lib/statusMeta.ts` + `components/ui/status-badge.tsx`,
  `normalizePhone()`/`toIndiaMsisdn()` in `lib/utils`, `components/ui/load-error.tsx`.
  Tests: `sharedHelpers.test.ts` (7).
- 🟢 **Silent-failure fix rolled out to 11 pages** — `tasks`, `expenses`, `notices`, `maintenance`,
  `guests`, `visitors`, `reports`, `staff`, `billing`, `settings`, resident `home` now show an error +
  Retry (or inline error) instead of a blank page when a load fails. Optimistic mutations preserved.
  Gate: lint 0 · tsc 0 · 197 unit.
- 🟢 **normalizePhone rollout** — 6 canonical last-10 phone-key sites now use the shared helper
  (`rent`/`visitors`/`guests`/`residents` services, `AddTenantModal`); country-code-aware and
  OTP/full-digit sites deliberately left (see `EXPLORATION-FINDINGS.md` §normalizePhone).
- 🟢 **StatusBadge adoption** — maintenance (deleted its local `STATUS_META`) + staff account pill now
  use the shared `statusMeta`/`<StatusBadge>`; composite rent/bed badges left as-is (regression risk).
- 🟢 **PageHeader reshaped to match the bottom nav bar (edge-curved).** On phones the header is now
  full-bleed to the screen edges with curved BOTTOM corners (`rounded-b-[26px]`), solid white, bottom
  border + downward shadow — a mirror of the bottom tab bar's `rounded-t-[26px]` — instead of the old
  inset floating pill with gaps on all sides. `-mx-4` cancels `<main>`'s `px-4`; resets to the floating
  pill at `sm` (where main padding grows to `px-6`, so no partial-inset gap). `components/ui/dashboard-kit.tsx`.
- 🟢 **Skeletons now match the real page structure.** `settings`, `profile`, `staff`, `billing`,
  `analytics` used to replace the whole page (incl. the header) with a generic `HeaderSkeleton`, so the
  header shape JUMPED when data arrived. They now render the REAL `PageHeader` during load with only the
  body as a skeleton — the header is identical loading→loaded. (Other pages already kept their header.)
- 🟢 **`fetch` → `apiClient` migration — DONE (110 → 27 calls; every remaining one is intentionally raw).**
  Routed all eligible client calls through `lib/client/api.ts` (`apiGet/apiPost/apiPatch/apiPut/apiDelete`)
  so headers, JSON, and non-ok→error are handled in ONE place. Migrated across ~30 files: tasks, expenses,
  notices, maintenance, guests, visitors, staff, billing, settings, profile, inventory, utilities, support,
  discover, resident-tenancy, **dashboard (11/15), admin console (7/9) + AdminPgManage/PgFeatures/UsersPanel/
  AdminSupportPanel**, and the owner/resident/tenant components (AddTenant, CheckInGuest, AddProperty,
  StaffPermissions, RaiseIssue, RateStaff, RentStatusCard, GmailConnectCard, Pg/TenantPhotoGallery,
  BankCsvReconciler, PropertySetupWizard, PgDetailDrawer). ~15 now-dead readApiError/apiErrorMessage
  imports removed. Gate after every file: tsc 0 · lint 0; build ✓; 197 tests.
  - **The 27 remaining raw `fetch` calls are deliberately raw** (migrating would change behaviour):
    auth/session (login×2, useAuth, IdleLogout, admin+dashboard session POSTs — 409 SESSION_SUPERSEDED,
    no redirect-on-401); uploads (uploader, ownerAvatar — presigned PUTs); logger beacon; analytics
    (inspects 403+FEATURE_DISABLED + requestId header); TenantPortalView (429 lockout); useOwner background
    reload; dashboard send-reminders (reads body code on non-ok); support/AdminSupportPanel markRead +
    WhatsAppReminderModal (best-effort fire-and-forget).
- 🟢 **Service-layer refactor — DONE (scoped to business/admin routes).** Moved Firestore access out of
  routes and into services so each module's data logic has ONE home:
  - `resident/me` → `residentsService.myTenanciesEnriched()` (PG-name/UPI enrichment).
  - `rent/[id]/claim` → `rentService.claimPayment()` (UTR dedup + pending→verify transaction).
  - `admin/features` → new `adminPgService` (getFeatures/setFeature + property mirror + cache invalidation).
  - `admin/manage` (updateOwner) → `ownersService.adminMergeUpdate()` (read-merge-validate-upsert).
  - `admin/accounts` → new `adminAccountsService.setAccountStatus()` (owner/staff/tenant suspend: claims +
    token revoke + portal-token invalidation + audit). **Also added the missing PATCH handler** — the PG
    detail panel's suspend/reactivate button POSTed `PATCH {ownerId, accountStatus}` to a route that had
    only POST with a different schema, so it silently 405'd; now wired + working.
  - `admin/claims` → `adminUsersService.grantSuperAdmin()`.
  - All 6 routes now 0 direct `adminDb`. Gate: tsc 0 · lint 0 · 198 tests · build ✓.
  - **Deliberately LEFT route-level (not business modules):** cron jobs (metrics/cleanup/backup —
    cross-collection batch orchestration), auth/session + health + flags (infra/security plumbing),
    portal/unlock + send-reminders + subscriptions + resident/tenancy (already thin / justified).
- ⚪ Earlier context:
  (~18 sites), raw `fetch` → `apiGet/apiPost` (105 sites), ~15 routes onto their services. See
  `docs/EXPLORATION-FINDINGS.md` §B/§G.

## Found during service-layer refactor (27 Nov 2026)
- 🟢 **Fixed: UTR lock was never released on claim rejection (pre-existing bug).** `rent/[id]/claim` locks
  the UTR under `hashUtr(ownerId, utr)` = **SHA-256** (`utr_claims/{sha256}`), but `rentService.rejectClaim`
  deleted `utr_claims/{ownerId}_{UTR}` = **plaintext key** — they never matched, so a rejected claim's UTR
  stayed locked forever and the resident could never re-submit that same UPI reference. *Fix:* `rejectClaim`
  now deletes `hashUtr(data.ownerId, data.paymentReference)`. Regression test:
  `tokens.test.ts` ("UTR lock key is hashUtr, NOT the plaintext …").

## Section-F visual / responsive audit (27 Nov 2026)
Full write-up in `docs/EXPLORATION-FINDINGS.md` §F. Fixes:
- 🟢 **Drawer focus trap** — the docstring claimed a focus trap but only did focus entry; Tab escaped to
  the page behind. Added a real Tab/Shift+Tab wrap. `components/ui/drawer.tsx`.
- 🟢 **ConfirmDialog a11y** — had no focus entry/trap/restore at all (it's an `alertdialog`, often
  destructive). Added focus entry + trap + restore. `components/ui/confirm-dialog.tsx`.
- 🟢 **Dialog height on short landscape** — `ConfirmDialog` + `IdleLogout` had no max-height, so a dialog
  with a reason textarea could push its buttons off a landscape phone. Added
  `max-h-[calc(100dvh-1.5rem)] overflow-y-auto`.
- 🟢 **Admin bottom-nav overflow** — `min-w-[56px]` per tab × 4 + centre FAB could exceed a 320px viewport;
  now `min-w-0` + truncating label (the `flex-1` button keeps the tap area). `app/admin/page.tsx`.
- 🟢 **z-index scale documented** in `globals.css` (overlays stack intentionally, not ad-hoc).
- 🟢 Verified fine (no change): tablet data-tables/bed-grid (sidebar-aware), `t/[token]`+`portal/[token]`
  (`TenantPortalView` fully responsive), reports/analytics charts at 320px. Gate: tsc 0 · lint 0 · 198 tests · build ✓.

## Adversarial re-audit of the session's work (27 Nov 2026)
Re-checked everything built this session for real-world edge cases / production bugs. Found + fixed:
- 🟢 **401 session-expiry was unhandled (dead interceptor).** `apiClient` defined `SessionExpiredError` +
  `addResponseInterceptor` but nothing used them — an expired/revoked session only toasted and left the
  user stuck. New `useSessionExpiryRedirect` (Owner + Resident shells) reloads once on a 401 → the
  server-gated layout redirects to the correct login. Loop-guarded; 403 excluded; no conflict with
  `useAuth`'s raw session refresh.
- 🟢 **tenant.phone stored full digits while resident.phone stores 10 → `myTenancies` exact-match could
  miss tenancies** for a country-code tenant. Now `normalizePhone()` on write (`tenants.service`). Normal
  UI already sent 10 digits (no active bug); this hardens non-UI/legacy callers.
- 🟢 **Phone inputs capped to 10 digits.** `CheckInGuestModal` + `visitors` used a raw `<Input>` with no
  cap; both now use the shared `PhoneInput` (10-digit cap + fixed `+91`). Matches the "enter 10, backend
  owns +91" model (storage is 10-digit; +91 added at WhatsApp/SMS/display).
- 🟢 **Verified sound (no change):** `useAsyncData` run-id guard; optimistic overlays survive a failed
  post-mutation reload; drawer/dialog focus trap is compatible with the portaled `Dropdown`; bodyless
  `apiPost` matches body-less routes. Gate: tsc 0 · lint 0 · 198 tests · build ✓.
- 🟢 **Fixed: `tel:` hrefs now use E.164 `+91`.** All 7 `tel:` links (tenants ×2, dashboard tenant +
  emergency contact, guests, portal, PgDetailDrawer) used the bare 10-digit number — dials fine locally
  but could misdial when roaming / region-set-abroad / in a VoIP dialer. New `telHref()` helper in
  `lib/utils` builds `tel:+91XXXXXXXXXX` (strips to the last 10 digits, returns `''` for a non-10-digit
  number so the link is inert rather than dialing garbage). Tests: `sharedHelpers.test.ts` (+2 → 200 total).

## Per-resident Gmail rent reminders (28 Nov 2026)
Previously: reminders were WhatsApp/call per-resident, and email was ONLY the bulk "email all unpaid" button.
Built the single-resident email counterpart (owner's connected Gmail):
- 🟢 **New route `POST /api/rent/[id]/send-email-reminder`** — ownership-checked (403), unpaid-only, returns
  distinct codes: `GMAIL_UNAVAILABLE`/`GMAIL_NOT_CONNECTED` (prompt connect) and a 200 `NO_RESIDENT_EMAIL`
  (offer WhatsApp). Gate: `owner/staff` + `collect_rent` (same as WhatsApp + the bulk button).
- 🟢 **Shared service method `rentService.sendEmailReminderForRecord()`** + `buildReminderEmailHtml()` —
  single source of truth for the email body + `lastRemindedAt` stamp; the BULK route was refactored to
  reuse it (removed its duplicated inline send/HTML).
- 🟢 **UI in BOTH places** (as requested): the bed detail drawer ("Email rent reminder", shown only when
  rent is due) and each row of the WhatsApp reminder modal (a Mail button next to Copy/Send). Shared client
  helper `lib/client/rentReminders.tsx` → on no-email it **falls back to WhatsApp for that resident**; on
  Gmail-not-connected it shows a toast with a one-tap **Connect** action → `/settings#gmail` (new anchor).
- ✅ Gate: tsc 0 · lint 0 · 200 tests · build ✓.

## Tab navigation lag / stale page (28 Nov 2026)
Owner report: "tap a tab → it highlights fast but the PREVIOUS page stays for a few seconds, then shifts"
and "sometimes the tab moves but the page shows the previous page." Two root causes, both fixed:
- 🟢 **No `loading.tsx` → App Router kept the OLD page on screen while fetching the next route's RSC.**
  Added `app/(owner)/loading.tsx` + `app/(resident)/loading.tsx` — a Suspense boundary so the content area
  swaps to a skeleton INSTANTLY on navigation (the shell/tab bar stays mounted), then the real page streams
  in. No more lingering on the previous page. (Was flagged at the start of the session: only root-level
  error/not-found existed, zero loading files.)
- 🟢 **Optimistic tab highlight could stick to the WRONG tab.** `bottom-tab-bar` cleared the pending
  highlight only when `pathname` EXACTLY matched the tapped href — so a rapid double-tap or a redirect left
  the highlight stuck on a tab you weren't on (tab shows active, content is elsewhere). Now it records the
  pathname at tap time and clears the moment the pathname CHANGES at all (landed on target, another tab, or
  a redirect). Render-time clear, no setState loop.
- Admin console tabs are local state (not routes) → unaffected; desktop sidebar `<Link>`s also benefit from
  `loading.tsx`. Gate: tsc 0 · lint 0 · 200 tests · build ✓.

## Top header edge-curved to match the bottom tab bar across the full mobile/tablet range (28 Nov 2026)
Owner wanted the top `PageHeader` to mirror the bottom tab bar on ALL pages — full-bleed to the screen
edges (no outside margin) with curved BOTTOM corners — exactly inverse to the bottom bar's curved top.
- 🟢 **Fixed: the header reverted to a floating inset pill too early (at `sm`), while the bottom bar is
  full-bleed until `md`** — so between 640–768px (tablet portrait) the header was a pill but the bottom bar
  was still edge-curved (inconsistent). The edge-curved full-bleed header now spans the WHOLE range where
  the bottom bar exists (below `md`, since the bar is `md:hidden`), reverting to the inset pill only at
  `md+` where the sidebar layout replaces the bottom bar. Negative margins match `<main>`'s padding at each
  breakpoint (`-mx-4` below `sm`, `-mx-6` from `sm`) so there's NO outside gap at any width. The in-bar vs
  below-bar `actions` split moved `sm`→`md` to match.
- 🟢 **Harmonized the resident shell's `<main>` padding** to `px-4 sm:px-6` (was `px-4` only) so the shared
  PageHeader's negative margins cancel the gutter exactly in BOTH owner + resident areas (no over/under-pull).
- Shell top bars (`OwnerTopBar`, resident Home bar) were already edge-curved full-bleed. Gate: tsc 0 · lint 0
  · 200 tests · build ✓.

## Re-audit of the latest changes (28 Nov 2026) — found + fixed
- 🟢 **Staff "Connect Gmail" dead-end.** When the owner hadn't connected Gmail, a STAFF member (who can
  send rent reminders via `collect_rent`) got a "Connect" button → `/settings` → bounced by `OwnerOnlyGuard`
  (Settings is owner-only). The reminder helper now takes `isStaff`: staff see "ask the PG owner to connect
  Gmail, use WhatsApp for now" (+ WhatsApp fallback) instead of a dead-end button. `rentReminders.tsx`,
  `WhatsAppReminderModal` (new `isStaff` prop), dashboard.
- 🟢 **Tab-bar optimistic highlight safety net.** The render-time clear only fires when `pathname` moves; a
  navigation that never resolves (redirect back to same route, cancelled nav) would leave the highlight
  stuck. Added a 2.5s timeout fallback that clears it so the bar always falls back to the real `pathname`.
- 🟢 **Verified sound (no change):** edge-curved header inside pages' own `max-w-*` wrappers (the max-w only
  constrains at widths where the header has already reverted to the inset pill → no overflow; `overflow-x-clip`
  backstops anyway); `useSessionExpiryRedirect` interceptor is cleaned up on unmount (no leak/double-fire)
  and the portal pages use raw fetch + aren't in the shell, so no false 401-reload; `phoneLast4` unchanged
  by the tenant-phone normalization (last-4 is identical with/without a country code); `send-email-reminder`
  treats `verify` as remind-able, consistent with the existing bulk + WhatsApp flows. Gate: tsc 0 · lint 0 ·
  200 tests · build ✓.

## Re-audit of PWA + favicon/SEO work (28 Nov 2026) — bugs caught + fixed
- 🟢 **Staging would have become indexable.** My new root `robots: {index:true}` + `app/robots.ts` (Allow /)
  removed the old staging noindex. Now BOTH are production-gated: staging/preview/dev → full `noindex` meta +
  `robots.txt: Disallow: /`. Verified by building with `NEXT_PUBLIC_APP_NAME="PGPass (Staging)"`.
- 🟢 **Service worker install could abort entirely.** `cache.addAll([OFFLINE_URL])` is all-or-nothing — a
  transient fetch error on the offline page would reject the whole SW install, leaving NO service worker.
  Changed to best-effort `cache.add().catch()` so install always succeeds.
- 🟢 **Verified sound (no change):** SW never caches HTML/API (network-first nav + only hashes `/_next/static`
  → no stale private data); discovery toggle chain is complete (settings PUT → schema → upsertProfile mirrors
  isListed/city/area to the properties doc → discovery query); the `properties [isListed, city]` composite
  index exists in firestore.indexes.json; all 7 `tel:` links use `telHref`; loading.tsx files are server-safe;
  favicon default removed (verified `/favicon.ico`→404 locally, branded icons in head).
- ⚪ **Deploy reminders (not code):** the favicon/robots/PWA fixes only take effect after the next deploy
  (staging still runs the old build). NOTE: no Firestore change this session — the `properties[isListed,city]`
  index is PRE-EXISTING (added in an earlier commit, not modified here); no `firebase deploy` is needed for
  this session's work. (Only worth a one-time check that that pre-existing index is live in the console.)
  InstallPrompt may miss the first-session `beforeinstallprompt` if it fires on the landing page (owner can
  always install via browser menu) — acceptable, low impact.

## PWA: admin app name + branded first-load loader (28 Nov 2026)
- 🟢 **Admin installs as "PG-Pass Admin", normal app as "PGPass".** Converted the static
  `public/manifest.json` → dynamic `app/manifest.ts` (served at /manifest.webmanifest) that keys off
  `ADMIN_HOST` (set only on the admin deployment). Verified both builds: no ADMIN_HOST → "PGPass";
  ADMIN_HOST set → "PG-Pass Admin" (name + short_name). Layout `manifest` + proxy matcher updated.
- 🟢 **Branded first-load loader (logo + spinning ring) instead of a bare icon.** The admin console's
  `isInitializing` state showed a bare `Loader2` spinner; now it reuses the existing branded `AuthLoader`
  (logo mark centred inside an animated gradient ring) — same component the owner/resident login already
  uses, so it's consistent across both apps (DRY, no new component). Verified live: `animate-spin` ring +
  "PG-Pass Admin" subtitle render. (Owner first-load keeps its content skeleton — better UX than a plain
  logo there; login paths already use AuthLoader.) Gate: tsc 0 · lint 0 · 201 tests · build ✓.

## Install prompt scope + login navigation fixes (28 Nov 2026)
- 🟢 **Install banner now shows ONLY on the public landing page** (moved from OwnerShell → app/page.tsx).
  No more persistent "Install" banner inside the owner/resident/admin app. Repositioned to the normal
  bottom (no tab bar to clear on the landing).
- 🟢 **"Back to Home" was broken in login forms** (both owner + admin). Clicking it went to `/`, which the
  proxy redirects back to `/login` for returning visitors (`pgp_seen` cookie) → it just bounced. Fix:
  AuthShell's back/logo links now use `/?home`, and the proxy honours `?home` to show the landing instead
  of redirecting. Verified: `/?home` + cookie → 200 landing; plain `/` + cookie → still 307 → /login.
  Admin's "Return Home" (which would loop on the admin host) was removed — admin is a separate console.
- 🟢 **Resident login had no way to reach owner/staff login.** Added an "Are you a PG owner or staff?
  Owner / Staff login" link → `/login`. (Owner login already had the reverse "Resident login" link.)
- Gate: tsc 0 · lint 0 · 201 tests · build ✓.

## PWA auto-update ("Update available" prompt + background sync) (28 Nov 2026)
- 🟢 **"Update available" prompt.** SW no longer `skipWaiting()`s on install → a new deploy's SW sits
  "waiting"; the client detects it (`updatefound` → `installed` with an existing controller) and shows a
  persistent toast with an **Update** button. Tapping it posts `SKIP_WAITING`; on `controllerchange` the
  page reloads ONCE onto the new version. Bump `VERSION` in `public/sw.js` per deploy to flag an update.
- 🟢 **Foreground auto-checks.** Registration calls `reg.update()` hourly so a long-open session catches a
  new deploy without reopening. First-install does NOT reload (guarded by `hadController`) — only a real
  update swap reloads, so no pointless first-visit flash.
- 🟢 **Android Periodic Background Sync (best-effort).** SW handles a `periodicsync` ('pgpass-update') event
  — warms the shell + pings open clients to re-check — and the client registers it (daily) ONLY when the
  `periodic-background-sync` permission is granted (installed Android PWA). Silently no-ops on iOS / every
  unsupported browser; the foreground path stays the reliable one.
- ⚪ **App NAME + ICON on an already-installed PWA genuinely cannot auto-update** — the OS owns the home-
  screen shortcut after install (true on iOS; unreliable on Android). NEW installs + reinstalls always get
  the latest. A rebrand would need existing users to reinstall (could add a one-time "re-add for the new
  icon" nudge if ever needed). Gate: tsc 0 · lint 0 · 201 tests · build ✓.

## Follow-ups (explicitly deferred, not forgotten)
- 🟢 **#6 avatar image upload — BUILT.** Private storage (never a public URL): client compresses to
  ≤512px WebP (EXIF stripped) → presigned PUT into `pending/{ownerId}/avatar/` → `POST /api/owners/avatar`
  confirm checks key ownership (strict UUID pattern, no path tricks), size ≤1 MB and magic bytes → moves
  to `avatar/{ownerId}/`, stores `owners.avatarKey`, deletes the previous picture → UI only receives
  short-lived presigned GET URLs (`GET /api/owners/avatar`); `DELETE` removes it. Change/remove from the
  mobile profile sheet and Settings (`OwnerAvatarEditor`); every avatar updates live. `Avatar` gained
  `src` with initials fallback (also when a URL expires). Data inventory updated. Tests:
  `tests/unit/ownerAvatar.test.ts` (7). Not exercised against real object storage locally (no MinIO/B2
  in this environment) — verify one upload on staging.

- 🟢 **Cross-panel & same-panel multi-account session / logout isolation — FIXED.**
  - **Cross-panel:** Separated Super Admin (`__pgp_admin_session`), Owner/Staff (`__session`), and Resident (`__pgp_resident_session`) cookie namespaces and Firebase client Auth instances (`getPanelAuth`), eliminating false `409 ACTIVE_SESSION_EXISTS` between panels and cross-panel logouts.
  - **Same-panel multi-account (slots `0..3`):** Added per-panel multi-account slots (`getPanelCookieNames(panel, slot)`, `__pgp_slots_<panel>`, `lib/client/tabSession.ts` fetch interceptor + `?pgp_u=<slot>` F5 sync, `getPanelFirestore(panel, slot)` for `onSnapshot`, strict slot resolution in `withAuth`/`getServerUser`/`proxy.ts`, and `Sign in another admin` option in `/admin`). Up to 4 accounts per panel can stay signed in on the same browser concurrently; logging out one account revokes and clears only that `(panel, slot)`. Tests: `tests/unit/sessionPanelIsolation.test.ts`.

## Staging dashboard 500s + CSP B2 warning (1 Dec 2026)
- 🟢 **`/api/owners/bootstrap` 500 (`FAILED_PRECONDITION: The query requires an index` on `tenants`).**
  `tenantsService.listTenants` queries `tenants(ownerId ==, orderBy createdAt desc)`, but `firestore.indexes.json` only had `(ownerId, deletedAt, createdAt DESC)`. Furthermore, `app/api/owners/bootstrap/route.ts` did not isolate `listBeds`/`listTenants`/`listRentRecords` failures, so one missing/building index bricked the entire dashboard (which `dashboard/page.tsx` reported as `"We couldn't reach the server in time..."`). **Fixed:** added `tenants(ownerId, createdAt DESC)` to `firestore.indexes.json`, isolated non-profile sub-queries in `/api/owners/bootstrap` so they degrade to live client `onSnapshot` listeners, and distinguished server `500` vs network/timeout errors in `dashboard/page.tsx`.
- 🟢 **`/api/owners/summary` missing `sum('monthlyRent')` + `propertyId` composite indexes.**
  Firestore `AggregateField.sum('monthlyRent')` requires the summed field (`monthlyRent`) in the composite index alongside the filtered fields (`ownerId`, `deletedAt`, optional `propertyId`, optional `status`). Added all 4 `beds` sum indexes + `rent_records(ownerId, propertyId, period, status)` + `rent_records(status, claimedAt)` to `firestore.indexes.json`. *(Deploy note: run `firebase deploy --only firestore:indexes` on staging & prod projects.)*
- 🟢 **CSP blocked virtual-hosted Backblaze B2 URLs (`<bucket>.s3...backblazeb2.com`).**
  `@aws-sdk/s3-request-presigner` emits virtual-hosted URLs (`pgpass-media-stage.s3.eu-central-003.backblazeb2.com`), which `lib/server/security/csp.ts` missed (`b2Origins` only listed `https://${B2_S3_HOST}`). Updated `buildCsp` to allow both path-style and `<B2_BUCKET>.<B2_S3_HOST>` in `img-src` and `connect-src`. Tests: `tests/unit/dashboardBootstrapAndCsp.test.ts`.
- 🟢 **`ownersService.upsertProfile` skipped `accountStatus`/`plan`/limits when a pre-onboarding stub doc existed.**
  `sessionRegistry` and `ownerAvatar` create `owners/{uid}` before onboarding completes, so `existing.exists` was `true` when `PropertySetupWizard` called `PUT /api/owners` — causing `upsertProfile` to omit `accountStatus: 'active'`, `plan`, `maxBeds`, and `nextReceiptSeq: 0` (leaving `Total PGs` in Admin Console at `0`). Fixed `upsertProfile` to backfill any missing onboarding defaults without overwriting provisioned values. Tests: `tests/unit/ownersOnboardingDefaults.test.ts`.
- 🟢 **Admin Console `Total PGs` / `Total Beds` / `Active Residents` & directory chips were stale or mismatched.**
  `getPlatformTotals()` in `lib/server/services/adminOverview.service.ts` returned `metrics/{today}` (written once at 00:30 IST by cron) all day, freezing platform stat tiles & donut charts at 00:30 AM numbers even after PGs/beds/residents changed; its fallback also counted soft-deleted beds and missed active onboarded owners lacking `accountStatus`. Now derives exact live counts directly from `allPgs` when unpaginated and from live `count()` aggregations (`deletedAt == null`) when paginated; `PG Directory` header chip shows `filtered/total` during search, `AdminSidebar` displays the directory count badge, and directory/detail cards use `occupiedBeds`. Tests: `tests/unit/adminOverviewTotals.test.ts`.
- 🟢 **Admin `getPlatformOverview` rent-record join uses `r.bedId`.** *(Fixed 1 Dec 2026 audit: joins by `bed.tenantId`.)*
  `lib/server/services/adminOverview.service.ts:209-212` keys `recordMap` by `r.bedId` instead of `bed.tenantId` (per AGENTS §6, rent records link to `tenantId`); deferred as a separate clean fix.

## Full project audit (1 Dec 2026) — see `docs/AUDIT-2026-12-01.md`
Phased audit of all routes, services, pages, queries and the reports in `docs/New_issues.md`.
Full findings (Location / Issue / Evidence / Impact / Root cause / Fix) and per-ID status live in the
audit doc; summary here so nothing is left silently open.
- 🟢 **P0** resident account linked to any tenancy by a typed phone → pass + PIN proof (`/api/resident/link`,
  `phoneVerified`); staff invite could hijack any existing account + mint its reset link; restore could occupy
  another owner's bed; re-running "Add Room / Bed" emptied occupied beds; move-out/delete left pre-generated
  bills that "Confirm all" marked paid → new append-only `cancelled` rent status.
- 🟢 **P1** Gmail OAuth state unsigned; staff permission gaps (bootstrap tokens, photos, uploads, reports, owner
  profile secrets); admin suspend gated by view-only perm; logout re-validated old sessions; cross-listing
  reviews; tenant quota counted moved-out residents; not-yet-due bills shown overdue; first bill backdated;
  reversal wiped part-payments; login never forwarded an existing session; pass portal asked full rent after
  a part payment and acted on the OLDEST bill; no password reset; 403 messages replaced by "permission-denied".
- 🟢 **P2/P3** ~35 items (DTOs, PIN-lockout race, photo quota, analytics accuracy, deposits, cron gating +
  365-day retention, landing pass lookup, discover case-insensitive city + error state, admin-host matching,
  admin overview join (closes the ⚪ item above), UX states/confirmations/error boundaries, bell read cost).
- 🟢 **Plan expiry enforcement** — decided + built 5 Dec 2026: reminders 7 days / 1 day before, 7 days' grace, then Free limits (nothing deleted). See `docs/AUDIT-2026-12-05.md`.
- ⚪ Deferred (architectural, fine at current scale): admin overview full-list reads, Gmail fan-out token
  caching, nightly full-tenant rescan, per-request duplicate auth reads, analytics `sum()` aggregates (need
  indexes deployed first), bundle splitting, bulk-confirm batching, presigned-PUT size signing, properties-per-plan
  cap, pass token/PIN in URL query, `PG_FEATURES.STAFF` enforcement.
- **Deploy:** existing resident-app accounts must link their stay once (pass link + PIN). No index deploy needed.
- `docs/New_issues.md` status: upload error → B2 CORS (`docs/B2-CORS-SETUP.md`); resident search → fixed +
  PGs appear only with Settings → Public Listing ON; admin URL → fixed; landing tabs + scrollbars → already done.

## Join-a-PG flow rebuilt: accept → chat → confirm room (2 Dec 2026)
- 🟢 **Accepting a join request didn't do anything useful.** Root cause: "Accept" only flipped
  `status: approved` and prefilled the dashboard's Add-Tenant form; the resident never heard back, had no
  way to reach the owner, no room was chosen, and an approved request with no stay was a dead end.
  *Fix — new lifecycle* (`lib/server/services/joinRequests.service.ts`):
  `pending → accepted (chat opens, contacts shared) → completed (owner confirms a specific bed)`, with
  `declined` / `cancelled` exits. Accepting allocates nothing. "Confirm room" creates the stay through the
  same `createTenant` path (bed vacancy, quota, first bill, pass link) **and completes the request in the
  same transaction** (a retry can't create a second stay), linking the stay to the requester's account
  (`tenants.residentUid`) so it appears in their app immediately — no phone guessing.
  - APIs: `POST /api/discover/[id]/join` (message, preferred sharing, move-in), `GET|POST
    /api/owners/join-requests` (accept/decline; staff need `manage_tenants` — previously any staff),
    `POST /api/owners/join-requests/[id]/confirm`, `GET|POST /api/join-requests/[id]/messages` (both
    sides, server-authorized), `GET /api/resident/join-requests`, `POST …/[id]/cancel`.
  - UI: owner **`/requests`** page (New / Talking / Closed, call + WhatsApp, chat, confirm-room picker of
    vacant beds, pass-link share); resident **`/resident/requests`** ("My requests", owner contact + chat
    once accepted, withdraw) + a Requests tab; in-app notifications both ways.
  - Isolation: every read/write scoped to the owner (`ownerId`) or the requesting resident; other parties
    get 404 (never a hint). One open request per PG (checked in a transaction), max 5 open per resident.
    A re-request gets a new id — closed threads are kept, never deleted.
  - Resident access resolves ONLY through `tenants.residentUid` (join request confirmed, or that stay's pass
    proved). Push/email resolution uses the same rule (`residentsService.uidForTenant` / `emailForTenant`).
  - Tests: `tests/unit/joinRequests.test.ts` (9), emulator flow `mock/flows/resident-portal.flow.test.ts`,
    E2E `e2e/zz-join-flow.spec.ts` (two browser contexts, full flow).

## Multi-account / multi-role / multi-panel security review (2 Dec 2026)
- 🟢 **P1 A browser slot is a position, not an identity.** A stale tab whose account signed out elsewhere
  acted as whichever account later took that slot (notices/expenses/beds written into the wrong PG).
  *Fix:* each tab records the uid it was rendered for (`setTabExpectedUid` — owner provider, resident shell,
  admin shell); every `/api` call sends `X-PGPass-Uid` (downloads: `?pgp_uid=`); `withAuth` + the
  custom-auth upload/photo routes answer 409 `ACCOUNT_SWITCHED` on mismatch and the tab reloads (max once
  per 15 s — no loops).
- 🟢 **P1 Slot-less downloads served the first signed-in account** (resident "Download my data", CSV
  exports). *Fix:* `apiDownloadUrl()` pins slot (incl. 0) + uid; ResidentShell re-syncs `?pgp_u` on every
  navigation (was mount-only).
- 🟢 **P1 Resident sign-up converted an existing owner into a resident** (owners carry no role claim).
  *Fix:* `register` refuses when an onboarded owner / active staff / admin record exists (a bare owner
  login stub — someone who tapped the owner login by mistake — is still allowed).
- 🟢 **P2 Staff of a suspended PG kept live Firestore reads.** *Fix:* rules `isActiveStaffFor` also needs the
  PG's owner doc active (missing ⇒ active, like withAuth). Test: `tests/rules/suspendedPg.test.ts`.
- 🟢 **P2 Any admin (e.g. support-only) could read every PG's residents + pass tokens from Firestore and
  open ID proofs.** *Fix:* owner-scoped rules no longer grant `isAdmin()` (the console reads through
  permission-checked APIs); ID-proof/evidence URLs need an active admin with `pg.manage`.
- 🟢 **P2 Suspending/revoking a warden didn't end their sessions; reactivating/re-inviting revived an old
  (lost-phone) cookie; re-invite wiped rating history.** *Fix:* suspend/revoke write the logout tombstone;
  re-invite merges (keeps tombstone + `ratingAgg`).
- 🟢 **P2 Pass-portal uploads/photo views failed whenever any panel session existed in the browser.** *Fix:*
  token + PIN in the request takes precedence over session cookies.
- 🟢 **P2 `recordReminded` emailed by an unverified phone** (left over from P0-1) → stay-based resolver.
- 🟢 **P2 Wizard for a 2nd property overwrote the primary PG's profile** (and blocked `manage_beds` staff) →
  profile PUT only during first onboarding.
- 🟢 **P3** bed status update now transactional; gallery listing scoped to the owner's own properties;
  ended/deleted stays can't raise new maintenance issues.
- ⚪ **P3 deferred:** push tokens aren't detached on logout (a shared device keeps the last user's pushes);
  upload/photo custom-auth routes skip the single-active-session check; idle logout doesn't save drafts;
  nightly bill generation uses `set` after an existence check (race window is milliseconds).

## Admin console + owner panel restructured into real pages (2 Dec 2026)
- 🟢 **Admin: everything lived in one 1,740-line tabbed page.** Now a shared `AdminShell` (auth gate, slots,
  permission-filtered sidebar/bottom nav) + routes: `/admin` (overview), `/admin/pgs` (directory),
  `/admin/pgs/[ownerId]` (one PG: profile, beds, residents, staff, features, manage/suspend),
  `/admin/residents` (NEW platform-wide residents: search by exact phone or name, suspend/reactivate),
  `/admin/upgrades|logs|support|admins`. `adminHref()` keeps links working on both the main host (`/admin/…`)
  and the `ADMIN_HOST` admin host (`/…`). Overview/directory now use per-PG `count()`/summary aggregates
  instead of reading every PG's beds/tenants/rent/staff (was ~3k+ reads per load). Resident phones are masked
  first-4 (the last 4 is the pass PIN); pass tokens in PG detail only for `pg.manage` admins.
- 🟢 **Owner: bed management lived inside the dashboard.** New **`/beds` "Rooms & Beds"** (grid, month picker,
  filters incl. maintenance, bed drawer with every action, add rooms, per-bed edit / maintenance / remove);
  `/dashboard` is now **Home** (stats, alerts, quick actions, read-only occupancy summary, join-request
  banner). Mobile tabs: Home · Beds · (+) · Residents · More. The wizard only edits the PG profile during first
  onboarding (adding rooms / a 2nd property no longer overwrites the primary PG), and new rooms get the next
  free room number.
- 🟢 Drawer focus jumped out of the field being typed in whenever the parent re-rendered (inline `onClose`) —
  fixed in `components/ui/drawer.tsx` for every drawer.
- 🟢 Server occupancy no longer counts beds under maintenance as occupied (Home and Rooms & Beds agree).
- ⚪ Admin "Active Residents" tile still counts moved-out residents (`deletedAt: null` after move-out) —
  product decision; same root as the deferred "moved-out residents in active queries" item.
- ⚪ Home hero: on ~390px phones the city in the location chip runs under the illustration (pre-existing).

## Final cold review of the 2 Dec work — found + fixed
- 🟢 **P1 "Verified phone" was not proof of the phone.** The first P0-1 fix marked an account's phone verified
  after ONE pass + PIN and then showed every stay under that phone across PGs. A pass proves only that stay:
  anyone could register as an owner, add a stay under a victim's number (they then know the PIN), link it, and
  read the victim's stays at other PGs + receive their notifications. *Fix:* linking is PER STAY
  (`tenants.residentUid`, set in a transaction; a stay already linked elsewhere is refused). All resident reads,
  notifications and review eligibility resolve only via `residentUid`; `phoneVerified`, `uidForPhone` and
  `emailForPhone` are gone. Regression test reproduces the attack (`tests/unit/auditServiceFixes.test.ts`).
  Trade-off: guest-stay reviews (matched by phone) are no longer possible — guests have no account link.
- 🟢 **P2 Owner join-request list was an unordered 200-doc scan** → status-filtered, newest-first query on the
  existing `join_requests(ownerId, status, createdAt DESC)` index. Resident duplicate/limit checks query open
  requests directly (no 50-doc cap). Legacy `approved` requests are treated as closed (no second stay).
- 🟢 **P2 A resident could land on a soft-deleted bed** (stale form) and re-adding that bed detached them →
  `createTenant` rejects deleted beds; batch revive only for empty beds; `deleteBed` transactional; occupied
  beds can't be renamed.
- 🟢 **P3** post-commit lookups can't 500 a committed accept/decline/cancel/message; unread counters subtract
  only what was seen; bulk reminders prefer the stay's email and skip (not abort) on a lookup error; confirm
  route + `/api/resident/me` return explicit DTOs; admin-hidden PGs no longer accept join requests; admin
  residents cursor validated; occupancy (incl. rent potential) excludes maintenance everywhere.
- ⚪ **P3 deferred:** rules still let an owner `get` a staff doc and active staff `get` the owner doc, which carry
  session-bookkeeping fields (and the owner's ENCRYPTED Gmail token). APIs strip them; low value without the
  cookie/key. Batch bed creation checks the plan quota outside the batch (two parallel adds could exceed it).

## Final cold review — frontend findings fixed (2 Dec 2026)
- 🟢 **P1 On the separate admin host the Admins page 404'd** — `proxy.ts` treated `/admins` as already under the
  `/admin` prefix (`startsWith('/admin')`). Now segment-exact. Old `/admin/...` bookmarks on the main host keep
  their path/query when redirected to the admin host.
- 🟢 **P2** admin PG directory ignored `?status=` on in-app links (read `window.location` during render) →
  `useSearchParams`; deposit "Mark Paid Out" hidden for rent-only staff (API needs `manage_tenants`); payment-proof
  screen showed "Claimed ₹0" + "no screenshot" (fields nobody writes) → shows the bill's balance and loads the real
  screenshot from `proofPhotoId` via a short-lived URL; Due/Pending totals counted beds with no bill → excluded
  (matches the "No bill" badge); admin nav badges load on first console load; confirm-room bed picker loads ALL
  beds (paged) and names the property for multi-property owners.
- 🟢 **P3** "Mark All Paid" asks for confirmation; an expired session no longer flashes the setup wizard; the logs
  filter no longer zeroes the error badge; "Go to Owner Dashboard" hidden on the admin host; upgrade approval
  double-submit guarded; stacked drawers — Escape closes only the top one and scroll stays locked; confirm-room
  rent "0" uses the bed rate (no developer error text); staff without rent access see "Occupied", not "No bill";
  OwnerShell no longer calls setState in an effect body; chat scrolls its own list (not the page) on iOS.
- ⚪ **P3 deferred:** "Add rooms" on a PG with >100 beds computes free room numbers from the first 100 only (the
  server then keeps existing beds and reports nothing added — no data harm).

## Owner mobile Menu sheet scrolled the page behind it (4 Dec 2026)
- 🟢 **Opening Menu (More) / the (+) sheet and swiping scrolled the background page.** Root cause: the sheets
  in `components/ui/bottom-tab-bar.tsx` never locked page scroll, and had no height cap or scroll area of their
  own, so a swipe on the long owner menu fell through to the page. Drawers / confirm dialogs only set
  `body { overflow: hidden }`, which iOS Safari ignores for touch scrolling.
  *Fix:* shared counted `lockPageScroll()` (`lib/client/scrollLock.ts`) pins the page (`position: fixed` at the
  current offset) and restores the exact scroll position on close — used by the menu sheets, every Drawer and
  the confirm dialog (nested overlays keep the lock until the last one closes). The sheet is now capped at
  85dvh with its own `overscroll-contain` scroll area; Escape closes it. Verified in Chrome at 375px: page stays
  put while the menu scrolls; position restored on close. Gates: tsc 0 · lint 0 · 317 unit · 51 E2E.

## Admin login flash, admin layout parity, Inspect sheet, navigation audit (4 Dec 2026)
- 🟢 **Correct admin login showed "Not an admin account" first.** The auth listener stored the user before the
  admin-claim check (a network round-trip) finished, so the gate rendered "signed in but not admin". Now a
  `claimChecking` state shows "Checking admin credentials…" until verified (`AdminShell.tsx`).
- 🟢 **Admin dashboard tiles were full-width rows** → same `StatTile` 2-per-row grid as the owner Home.
- 🟢 **Admin phone nav differed from the owner panel** (Dashboard as the centre button, own "More" sheet) → the
  shared `BottomTabBar`: Dashboard first tab · (+) Quick Actions · More = the same Menu sheet (badges, sign-out
  footer). `AdminBottomNav.tsx` removed. Shared bar gained `exact` (panel-root tabs) + `badge`.
- 🟢 **System Logs → Inspect hid the bottom tabs / awkward scroll.** Phone drawers now end above the bottom bar
  (`--bottom-nav-h` published by `BottomTabBar`); log details use one scroll (no nested boxes).
- 🟢 **Pages opened mid-way after choosing a menu item.** The scroll lock restored the previous page's offset
  after navigation; it now restores only on the same page (`lib/client/scrollLock.ts`).
- 🟢 **Navigation audit (every link in all panels):** Home "This Month" → this month's paid beds (was Analytics);
  Overview rows (collected / due / vacant / to verify) + occupancy chip → filtered Rooms & Beds; bed-chip preview
  scrolls into view; "+N more floors" is a link; overdue rows open the resident's bed; Residents rows + bed chips
  open their bed; Profile tiles only link to pages the account can open; resident notifications (rent, maintenance,
  notices, messages) open the resident's stay instead of the notifications page itself; join-request
  notifications open that exact request (`?id=`); all owner pages are in the proxy's protected list (sign-in returns
  to the page); admin Total Beds / Loaded Volume no longer point at the PG directory; upgrade requests link to the
  PG; admin error page stays in the console; 404 page is admin-host aware; public logo/"Back to Home" use `/?home`
  (plain `/` sent returning visitors to login). Resident "Pay Rent & Bills" renamed "Rent & Bills" (payment
  happens on the pass link).
- ⚪ Not verified: web push `fcmOptions.link` is relative (e.g. `/billing`); FCM documents an HTTPS URL — test one
  real push before relying on push deep links. No owner-side resident detail page or in-app resident payment
  exists yet (product decisions).

## Docs review — stale / missing docs (4 Dec 2026)

Checked every doc against the code (routes, services, pages, rules, cron, env).

- 🟢 `architecture-spec.md` rewritten where stale: it still said residents link to stays **by phone**,
  join requests pre-filled Add-Tenant, sessions were single-cookie, and it missed dozens of API routes
  (join requests, resident link/export, notifications, push, notices, tasks, visitors, reports,
  admin residents/admins/me, Gmail, avatar, summary), ~16 services, the admin pages, Rooms & Beds,
  Join Requests, `cancelled` rent status, `residentUid`, `notifications`/`push_tokens`/`admin_users`,
  admin permissions, panel slots + expected-uid guard + logout tombstone, rules changes, per-job
  cron, 365-day retention and the port-5000 dev server.
- 🟢 `README.md`: features table (join flow, link a stay, admin pages), auth providers (no phone
  auth), dev command on port 5000, `test:rules` gate, structure, docs links.
- 🟢 `data-inventory.md`: added linked resident account (`residentUid`), resident account, join
  requests + chat, in-app notifications, push tokens, tenant email; corrected tenant retention
  (365 days after deletion) and cancelled bills.
- 🟢 `PUSH-NOTIFICATIONS.md`: the "add a trigger" advice pointed to the removed `uidForPhone`
  (the P0-1 vulnerability pattern) → `uidForTenant(tenant)`; trigger table now lists all four push
  triggers + in-app-only join events; `fcmOptions.link` caveat.
- 🟢 `design-system.md` §5: one bottom-bar shape for all panels (per-panel tab table), More menu
  sheet, `exact`/`badge`, `--bottom-nav-h`, `lockPageScroll`, "every arrow navigates" rule.
- 🟢 `runbook.md`: new §4 deploy checklist (rules/indexes, env, `ADMIN_HOST`, B2 CORS, cron
  secrets, smoke test, one-time notes for this release) and §5 support playbook.
- 🟢 `B2-CORS-SETUP.md` + `infra/b2-cors.dev.json`: dev origin `localhost:5000` added (kept `:3000`).
- 🟢 Status notes on `New_issues.md` (all resolved), `multi-property-plan.md` (shipped),
  `EXPLORATION-FINDINGS.md` (historical); `AUDIT-2026-12-01.md` points to the later rounds and
  now says rules **must** be deployed.
- 🟢 Added `docs/README.md` (docs index); `AGENTS.md` links to it. `types/index.ts` comment on
  `Tenant.residentUid` now mentions the pass link.

## Privacy Policy & Terms review (4 Dec 2026)

`app/privacy/page.tsx` and `app/terms/page.tsx` were last written on 23 Nov and missed most of what
shipped since; two statements were false.

- 🟢 **False promise fixed — retention:** privacy said soft-deleted residents are purged after the
  7-day undo. Real behaviour: 7-day undo, permanent purge 365 days after deletion
  (`RETENTION_TENANT_DAYS`).
- 🟢 (decided 5 Dec 2026: photos are deleted with the resident record, 365 days after deletion — built in the nightly cleanup) **False promise removed — photos:** privacy (and `data-inventory.md`) said move-in/out photos are
  deleted 90 days after checkout. Nothing does this: `PHOTO_RETENTION_DAYS` is unused and
  `photosService.deletePhoto` has no caller, so private photos/payment screenshots are kept
  indefinitely (even after the tenant doc is purged). The policy now says "kept with the stay record,
  deleted on a verified erasure request". **Owner decision:** add a cleanup step that deletes private
  photos N days after move-out (hard delete of dispute evidence — needs sign-off), then restore the
  promise.
- 🟢 Privacy rewritten to cover: owner vs PG-Pass roles; resident app accounts (phone is contact
  only); per-stay linking (owner confirm or pass + PIN, never phone); join requests + chat; reviews
  (public with name) and staff ratings; in-app + push notifications and push tokens; owner support
  chat; Gmail/email/SMS providers (only when a PG sets them up); hashed IP for rate limiting;
  PII-redacted logs; essential cookies only (panel session cookies, visited marker, 10-min Gmail
  OAuth cookie) and local storage cleared on logout; who sees what (owner, permitted staff, admins
  with logged role-limited access, public listing fields); security (hashed pass links, PIN lockout,
  one active device, idle sign-out 15/30/60, expiring photo links, encrypted backups); full
  retention list (backups 30 d, logs 90 d, expired passes 30 d, cancelled bills kept); DPDP rights
  incl. nomination and the Data Protection Board; under-18 guardian consent.
- 🟢 Terms rewritten to cover: PG-Pass is not a party to the stay; unverified payments until owner
  confirms; accounts (one active device, owners responsible for staff, staff email must be new);
  join requests (no reservation, accept = chat, stay only on confirmed room, withdraw, max 5 open);
  linking only your own stay; owner duties (accurate records, tell residents, no ID uploads, public
  listing fields); reviews (verified stays only, public, may be hidden); plan limits (Free
  20 beds / 40 photos / 0 staff; Growth/Pro; UPI + manual verification); notifications/reminders;
  suspension (owner suspension suspends staff); availability; changes. Removed the wrong
  "12-digit UTR" wording (the form accepts 6+).
- 🟢 Made "Download my data" match the policy: `residentsService.exportMyData` now also returns the
  resident's join requests (with chat), PG reviews, staff ratings and notifications — own records
  only (test in `tests/unit/joinRequests.test.ts`).
- ⚪ Not verified from code (project config): Firestore location `asia-south1` stated in the policy —
  confirm in the Firebase console. Not added (legal choices for the owner): a liability cap and a
  minimum age for resident accounts.

## App tour (`npm run tour`) + what it found (5 Dec 2026)

Added `tour/` + `scripts/app-tour.mjs` + `playwright.tour.config.ts`: one command starts the
emulators and the app if needed, seeds a realistic two-PG dataset (`tour/data.ts`, real-calendar
dates, Indian names, 12-digit UTRs, real vendors, `example.com` emails, `tour-*` ids only), and
drives Chrome with a visible cursor through every panel, menu page, link and main flow, plus a
phone-size pass. Results in `tour-results/summary.md` + HTML report (videos when Playwright's
ffmpeg is installed). Docs: `tour/README.md`.

- 🟢 **Phone Menu → "My Profile" left the page scroll-locked** (`components/ui/bottom-tab-bar.tsx`):
  grid items closed the sheet on tap but links in the sheet's `footer` didn't, so the Menu stayed
  open over the profile page and the page couldn't scroll. Footer link taps now close the sheet,
  and any route change closes both sheets (adjust-during-render).
- 🟢 Resident sign-up labelled the phone field "Phone (links you to your PG)" / "Phone (PG link)" —
  wrong since phones stopped linking stays (P0-1). Now "Mobile number"; stale comment in
  `app/api/resident/link/route.ts` fixed.
- 🟢 Admin → Upgrade Requests cards showed only a truncated owner id. They now show the **owner's
  name and PG name**, the owner id, an "Open PG" link and the request date. The GET route returned
  raw `subscription_requests` rows straight from a route-level query; it now calls
  `subscriptionsService.listForAdmin()`, an explicit DTO with the owners resolved in one batched
  `getAll` (no UPI / session fields; a deleted owner reads as "Unknown owner"). Tests:
  `tests/unit/adminUpgrades.test.ts`; the tour checks the card.
- 🟢 The admin console never showed an owner's **plan**. Now: PG directory rows show a plan pill
  (Free grey · Growth violet · Pro amber · red when a paid plan has expired), `beds used / plan
  limit`, and "Ends in N days" / "Expired dd/mm/yyyy" when it needs attention; searching "growth" or
  "free plan" filters by plan. The PG page shows the pill in its header and a Plan tile (beds used
  of the limit — red when over — and "Until dd/mm/yyyy"). `toAdminOwner` now sends
  `subscriptionExpiresAt` as ISO — a raw Admin-SDK Timestamp reached the browser as `{_seconds}`,
  which `tsToDate` can't read. Shared helper `components/admin/PlanBadge.tsx`; tests in
  `tests/unit/adminPlan.test.ts`; the tour checks both screens. Expiry is shown, still not
  enforced (open decision P1-10).
- 🟢 Tour runner: the app's log was written inside the project (`tour-results/logs`), which the dev
  server watches → a rebuild/reload loop on cold starts ("Checking admin credentials…" forever).
  Logs now go to `node_modules/.cache/pgpass-tour/logs`.
- Runner pitfall fixed during build-out: servers started with `--keep` wrote logs into a pipe to the
  exiting runner and hung; they now write straight to `tour-results/logs/*.log`.

## Workflow audit (5 Dec 2026) — see `docs/AUDIT-2026-12-05.md`

Phase 1 fixed every open item already in the docs; Phase 2 audited every flow module by module
(no sub-agents). Highlights (all 🟢, details + tests in the audit doc):
- Security: open redirect on `/login?from=`; maintenance-only staff could read every resident's name +
  phone through bed data; owner/staff docs (session ids, Gmail token) readable across accounts; any
  admin claim could read all support chats; pass PIN in a URL query; staff-delegation switch unenforced;
  staff of inactive accounts/PGs could sign in.
- Money: a rent agreed at move-in was used only for the first bill (later bills used the bed price);
  monthly expense totals stopped at 100 entries; one UTR could pay for two plan upgrades.
- Messaging: notices went to moved-out residents and to residents of the owner's other PGs; a relative
  push link made FCM reject sends and the sender then deleted every device token; push tokens survived
  logout.
- Counts / UI: moved-out residents counted as active (admin + owner Home + Residents); Home hero overlap
  on phones; reopened tasks kept "completed by"; admins couldn't reject upgrade requests and owners never
  saw a request's status.
- Decisions (5 Dec): plan expiry → reminders, 7-day grace, Free limits; private photos → deleted with the
  resident record.
- Deploy: rules + 3 new composite indexes (runbook §4).

## Design: soft 3D cards without white frames + full-width pages (5 Dec 2026)

- 🟢 Every card/tile/banner showed a hard white (or pale-lavender) 1px frame plus a white inset top line
  on the lavender page. Removed from the shared surfaces (`.app-card`, `.glass-solid`, `.well`,
  `.tint-card`, `.hero-gradient`, `--shadow-glass`, `--shadow-tile`) and from ~75 per-component
  `border-white` / white-inset uses in 40 files; depth now comes from layered shadows. Kept: form
  fields, buttons, status-coloured borders, in-card dividers, avatar rings, chips on the purple hero.
- 🟢 Several pages showed one narrow centred column with empty space on both sides: Settings, Staff,
  Billing, Analytics, Reports, Support, the whole resident app (672px), the pass portal, the setup
  wizard, Privacy/Terms, the landing CTA and the error/no-access cards. All now fill the content area
  (shells capped at 1600px for very wide monitors). Sign-in forms and the PIN screen stay compact.
- Checked visually at 1366px and 390px; functional recheck: typecheck/lint 0, unit 352/352, tour
  280/280, e2e 51/51, build ✓. Rules documented in `docs/design-system.md` §3.

## Phone overflow + "tab changes but old page stays" (6 Dec 2026)

- 🟢 **Admin dashboard "Recent PGs" and "Platform Queue" ran off the screen on phones** (423px wide on a
  390px screen). Their grid had columns only for `lg`, so on phones the single `auto` column grew to the
  longest line ("Lakshmi Narayanan · 5/10 beds occupied") instead of truncating. Added `grid-cols-1` to
  that grid and to the 9 other grids with the same pattern (landing, owner Home ×2, profile, PG
  directory, admins, analytics card, owner support). A scan of every page in all three panels at 390
  and 360px found two more — Admin → Owner Support (620px) and PG Directory at 360px — both fixed by
  the same change; now none overflow. The tour's phone pass now fails any page wider than the screen.
- 🟢 **Tapping a tab highlighted it but the old page stayed** (owner, resident, admin). The tab bar lit
  the tapped tab at once (by design) but the App Router keeps the previous page until the next route
  arrives — its `loading.tsx` is only instant once prefetched, often not yet on a phone / cold server —
  and the highlight reset after 2.5 s, jumping back to the old tab on slow networks. Now the tab bar,
  both desktop sidebars and the page area share one state (`lib/client/navPending.ts`): the tapped
  item lights up and the content switches to the loading skeleton at once (`NavPendingContent` in every
  shell) until the new URL takes over; 10 s safety reset if a navigation never lands. Added
  `loading.tsx` for the resident and admin areas (owner had one). Measured with 600 ms network delay:
  old page gone in 30–110 ms (was 600–1100 ms), every tab settles on the right page.
- Recheck: typecheck/lint 0, unit 352/352, tour 280/280 (+ phone overflow checks), e2e 51/51, build ✓.

## Scale & Spark-plan audit (8 Dec 2026)

Full report: `docs/AUDIT-2026-12-08-SCALE.md`. Owner constraint: Firebase Spark (free) only, no card, ₹0 until revenue.
- 🟢 **S1** owner live lists (beds / residents / bills) capped at 100 while Pro sells 500 beds → window 1000 (`LIVE_LIST_LIMIT`, rules `boundedLiveList`), "showing first N" notice.
- 🟢 **S2** nightly billing read every resident ever, in one 30 s request → resumable full pass per month + incremental nightly passes, lease lock, 15k reads/day budget.
- 🟢 **S3** nightly backup loaded the whole DB in one request → rolling backup, 15k reads/day, parts of 2,000 docs; join-request chats now backed up (were missing).
- 🟢 **S4** plan-expiry job stopped at 1,000 paid owners → reads only plans ending ≤ 7 days / in grace, paged.
- 🟢 **S5** "email all unpaid" read 200 bills incl. paid, timed out ~40 emails → pending only, paged, rounds with `nextCursor`.
- 🟢 **S6** notice / message fan-out fired everything at once → bounded concurrency + time budget, shortfall logged.
- 🟢 **S7** PG search only looked at the first 50 PGs of a city → `cityKey` + `searchKeys` (prefixes, Indic scripts), cursor paging, one-time backfill.
- 🟢 **S8** suspended PGs stayed public and joinable → `ownerSuspended` mirrored onto properties, `isPubliclyVisible()`.
- 🟢 **S9** 10/min/IP sign-in & sign-up locked out PG Wi-Fi / carrier-NAT users → 60/min; IP from platform headers.
- 🟢 **S10** client error reports: one write each → browser de-dupe + one folded doc per error per hour (`count`).
- 🟢 **S11** auth caches never evicted → size-capped `TtlCache`.
- 🟢 **S12** cleanup could exceed Spark's 20k deletes/day → 8k/day budget, resumable.
- 🟢 **S13** quota exhausted → generic 500 + failing log write → friendly 503 `SERVICE_BUSY`.
- 🟢 **H1** hard deletes of business data → soft: resident photos, gallery photos (`removed`), UTR ledger (`releasedAt` + `history`).
- 🟢 **F1** no bed transfer (move-out + re-add broke links/history) → **Move bed** (`POST /api/tenants/[id]/transfer`).
- 🟢 Found while testing: Indic names (Hindi, Kannada…) split at vowel signs in search words → `\p{M}` kept in words.
- 🟡 Spark capacity ≈ 50–150 active PGs/day (estimate) — move to a paid plan once owners pay. Roadmap gaps listed in the report §3.
- Recheck: typecheck/lint 0, unit 371/371, rules 238/238, mock 102/102, e2e 52/52, build ✓.

## Roadmap features (8 Dec 2026, same day)

- 🟢 **Rent revision** (`/api/tenants/[id]/rent-revision`, `scheduledRent`, `rentHistory`), **advance rent**
  (`/api/tenants/[id]/advance`, `prepaid` bills, move-out refund notice), **resident self-delete** (soft,
  30-day restore) + **owner closure request**, **weekly mess menu** (`mess_menus`). Details: AUDIT-2026-12-08-SCALE §3.
- 🟢 Bed transfer dropped utility shares from future unpaid bills (replaced all line items) → `withBaseRent`.
- ⚪ Police records (not needed), attendance (Spark writes), GST (exempt for most) — not built.
- 🟢 **PG house rules & terms** (owner request): per-PG timings + default rules (pre-ticked) + own rules, versioned
  (`house_rules`); acceptance required to send a join request (`RULES_NOT_ACCEPTED`), carried into the stay; current
  residents accept in app / pass page and again after changes; owner sees status in the bed drawer.

## Demo seed + two production fixes it found (8 Dec 2026)

- 🟢 **Demo seed** (`seed/`, `npm run seed -- --target=emulator|dev|staging`): 8 owners, 12 PGs (incl. a 110-bed PG),
  ~186 stays, 18 resident accounts, 6 wardens, 5 admins, one file per role, built ONLY through the production services;
  Firebase-style UIDs, a unique strong password per account, isolation checks that fail the run on any leak. `seed/README.md`.
- 🟢 **One current stay per resident account** (owner request): confirming a join request or linking a pass for an account
  that already has a stay without a move-out date (in any PG) → 409 `OPEN_STAY_EXISTS`; past stays link freely.
  `TenantsService.assertNoOtherOpenStay`, `tests/unit/oneOpenStay.test.ts`.
- 🟢 **Bug (found by the seed):** `ownersService.upsertProfile` returned early when the owner doc did not exist yet, saving
  only part of the profile — city, area, "list my PG", rent due day and late fee were dropped and the PG was never
  published to search. Normal sign-in creates a stub first so most owners never hit it; now first creation falls
  through to the full save.
- Recheck: typecheck/lint 0, unit 396/396, rules 242/242, mock 102/102, e2e 56/56, build ✓, seed ✓ (8/8 isolation checks).

## Recheck: independent code review + live browser run (9 Dec 2026)

Live run (real Chrome, seeded data, every role and new flow): 60/60. Code review findings, all fixed:
- 🟢 **High:** scheduling a second rent change replaced a scheduled change that had ALREADY started → it is now folded
  into the current rent first; replacing a still-pending change puts the months it had raised back to the current rent.
- 🟢 Nightly bill job wrote with `set` after a non-transactional existence check — a bill created meanwhile (advance
  rent, future move-in) could be overwritten → create-only writes (`ref.create`, ALREADY_EXISTS ignored).
- 🟢 Seed production guard missed the real production id `pg-pass` → allow-list (id must look like demo/dev/staging/qa/test,
  never the id in `.env.production(.example)`); anything else needs `SEED_ALLOW_PROJECT=<id>`.
- 🟢 Restoring a removed resident could create a second current stay → `assertNoOtherOpenStay` in `restoreTenant`.
- 🟢 "Record a future move-out date" advice couldn't be followed (move-out frees the bed at once) → message reworded.
- 🟢 Advance rent reserved a receipt number for a re-opened bill that keeps its own → gaps; now reserves only what it uses.
  Plus an idempotency key so a retry after a timeout can't pay N more months.
- 🟢 Editing an occupied bed's price changed the stay's rent but not the already-raised next-month bill → unpaid bills from
  next month follow (same rule as a revision).
- 🟢 Move-out refund report ignored part-paid future months → included.
- 🟢 Seed wipe deleted real users' identical (folded) browser-error logs → no longer wipes logs.
- 🟢 Soft-deleted owner photos kept using the plan's photo quota forever → `quotaReleased` on removal.
- 🟢 Bulk email reminders checked the time budget only between pages of 50 → checked before every round.
- 🟢 Bed drawer could show an outdated rent / an already-started "₹X from <month>" caption → uses this month.
- 🟢 Found in the live run: `/login` showed "Unable to sign in" for a deleted (disabled) account and reported expected
  refusals (suspended, staff access off, disabled) as client errors → friendly message, no log noise.

## Second recheck (independent review + live run, Dec 2026)

- 🟢 **Sign-in "Invalid JSON body" on a cold start** (found in the live run): `/api/auth/session` read the request body
  twice (a clone to pick the rate-limit bucket, then the original) — the second read could come back empty on a cold
  start, failing the first sign-in after a deploy / new instance. The body is now read once and passed to the handler.
- 🟢 Nightly bills: "already exists" was only recognised by the gRPC code (6); production uses REST, where it is code 10 →
  matched by message too. A failed page now always releases the job lease and keeps its counts.
- 🟢 Seed: the spec refuses to run unless started by `npm run seed` (and an emulator run needs BOTH emulator hosts);
  wipe-by-email only deletes accounts the seed created (seed / manifest uids); public mail domains (gmail.com, …) are
  refused for `SEED_EMAIL_DOMAIN`.
- 🟢 Email reminders: the first round of each request always runs, so a null cursor really means "all sent".
- 🟢 Advance rent: caption shows the first NEW receipt; `receiptNumber == null` checks.
- 🟢 Rent history "from" amount uses the rent actually in force (incl. a started scheduled change).
- `npm run check:live` — the live browser check is now a project script (scripts/live-check.mjs).

## Notes / decisions
- **Stack decision:** keep Next.js 16 + Firebase + B2 (production-grade, ₹0).
  `docs/product-blueprint.md` is treated as principles/scope/test-matrix, NOT a
  stack mandate (its Cloudflare/D1/Vite prescription does not override the working
  repo). Ground-truth stack doc: `docs/architecture-spec.md`.
- **Docs layout:** reference docs live under `docs/`; `README.md` and `AGENTS.md`
  stay in root. `AGENTS.md` MUST be in root — it's the agents.md convention AI
  tools auto-discover, and `next dev` re-creates a root `AGENTS.md` (its managed
  rules block), so keeping the full rules there avoids a split/duplicate file.
