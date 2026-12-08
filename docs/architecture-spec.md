# PG-Pass — Architecture & Project Reference

**What it is:** a mobile-first web app (installable PWA) for Indian PG / hostel
owners to manage rooms & beds, residents, rent, deposits, expenses, utilities,
guests, visitors, staff, tasks and notices — plus a public PG discovery directory
with photos & reviews, resident self-service accounts with a join-a-PG flow, a
token + PIN portal for residents without an account, and a super-admin console.
Built to run at **₹0 / no credit card** using free tiers.

**Who this doc is for:** any developer, operator, or AI agent who needs to
understand the whole system quickly. It describes **what exists today**
(last full pass: 4 Dec 2026). Fix history lives in `docs/ISSUES.md`; the 1 Dec
audit and its fixes are in `docs/AUDIT-2026-12-01.md`.

---

## 1. Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 16** (App Router; `proxy.ts` replaces `middleware.ts`) + **React 19** | One repo for UI + API; server components |
| Language | **TypeScript** (strict) | Type safety end to end |
| Styling | **Tailwind CSS v4** | Utility-first, mobile-first |
| Auth | **Firebase Auth** (Google + Email/Password) | 50k MAU free, no card |
| Database | **Cloud Firestore** | Free Spark tier, real-time listeners |
| Server admin | **firebase-admin** | All writes go through the Admin SDK |
| File storage | **Backblaze B2** (S3 API via `@aws-sdk/client-s3`) | 10 GB free, no card, private photos |
| Validation | **Zod** | Request body validation |
| Client libs | `qrcode`, `jspdf`, `canvas-confetti`, `react-hot-toast`, `lucide-react` (heavy ones lazy-loaded) | |
| Push (optional) | **FCM Web Push** | Free; off unless the two `NEXT_PUBLIC_FIREBASE_*` push vars are set (`docs/PUSH-NOTIFICATIONS.md`) |
| Email (optional) | Owner's own **Gmail** (OAuth) or **Resend** | No-op unless configured |
| SMS (optional) | Generic HTTP provider | No-op unless keyed |
| Tests | **Vitest** (unit + mock flows), `@firebase/rules-unit-testing` (rules), **Playwright** (e2e, system Chrome) | |
| Hosting | Any Next.js host (Vercel used for the main + admin deployments) | |

**UI design system ("Lavender Glass 3D"):** see `docs/design-system.md` — tokens,
components, page anatomy and navigation rules. Every panel uses the same shared
components (`components/ui/*`) and the same floating **bottom tab bar** on
phones/tablets (`components/ui/bottom-tab-bar.tsx`); desktop uses a sidebar.

---

## 2. Architecture Rules

1. **One repo, clean backend isolation.** All server-only code lives under
   `lib/server/` (`import 'server-only'`). Services never import
   `NextRequest`/`NextResponse` — they take plain args and return plain data.
2. **Server is the only writer.** `firestore.rules` denies **all client writes**
   (`allow write: if false`). The browser may only *read* (owner-scoped,
   real-time) and must go through `app/api/**` for every change.
3. **Config & constants are centralized** — `lib/env.ts` (validated env),
   `lib/config.ts`, `lib/constants/*`. No magic values or secrets in code.
4. **Money is stored in integer paise**, never floats.
5. **Secrets stay server-side.** No `NEXT_PUBLIC_` secret. Admin access is a
   Firebase custom claim (`{admin:true}`) + an `admin_users` doc, verified server-side.
6. **DTOs only.** Routes never return raw rows; resident/public routes never
   leak `token`, `upiId`, phone, email or internal fields.

### Request flow

```
Browser ──fetch (+ X-PGPass-Panel / -Slot / -Uid headers)──▶ app/api/**/route.ts
                      │  wrapper chain (compose in this order):
                      │  withErrorHandler( withAuth( withRateLimit( withValidation( handler ))))
                      ▼
                   lib/server/services/*.service.ts   (business logic, transactions)
                      ▼
                   Firestore (Admin SDK)  +  Backblaze B2  +  push / email / SMS (optional)

Browser ──onSnapshot──▶ Firestore   (read-only, owner-scoped, real-time)
```

---

## 3. Folder Hierarchy

```
proxy.ts                   Request proxy (Next 16): CSP nonce, admin-host routing,
                           root `/` forwarding, signed-out redirect for owner pages
app/
  page.tsx                 Public landing (owner + resident sections, pass lookup)
  (auth)/login/            Owner/staff sign-in (idle + kicked banners)
  (owner)/                 Owner console (server-gated layout + OwnerShell)
    dashboard/             Home: headline stats, overdue + refunds banners, quick actions
    beds/                  Rooms & Beds: bed grid, filters (?status= ?bed=), add/vacate,
                           mark paid / partial / verify, bulk "Mark All Paid"
    tenants/ requests/     Residents directory · Join Requests (accept → chat → confirm room)
    guests/ visitors/      Short-stay guests · visitor log
    analytics/ reports/    Charts · CSV exports
    expenses/ utilities/   Operating costs · utility bill split (owner-only)
    maintenance/ inventory/ tasks/ notices/
    staff/ billing/ support/ settings/ profile/ notifications/
  (resident)/resident/     Resident app: home, discover, requests, notifications,
                           tenancy/[tenantId]
  resident/login/          Resident sign-in (ungrouped, no auth gate)
  admin/                   Super-admin console (own login form; claim-gated):
                           page (overview) · pgs · pgs/[ownerId] · residents ·
                           upgrades · logs · support · admins · error.tsx
  portal/[token]/ t/[token]/   Tenant pass portal (hashed token + PIN)
  privacy/ terms/ not-found.tsx
  api/**/route.ts          All server endpoints (see §6)

lib/
  firestore.ts             CLIENT read-only real-time subscriptions
  config.ts env.ts         Config + validated env
  constants/               limits (sessions, panel slots, idle, retention, quotas),
                           status, routes, storage, amenities, permissions
                           (staff perms, admin perms, PG feature flags),
                           navAccess (staff page access)
  validation/              Zod schemas
  client/                  Browser helpers: api (fetch + panel headers), tabSession
                           (per-tab panel/slot/expected uid), scrollLock, uploader,
                           imageCompress, qrcode, receiptPdf, upi, bankCsv, push,
                           rentReminders, localData, logger, …
  server/                  SERVER-ONLY
    firebase-admin.ts      Admin SDK init (emulator-aware)
    auth/                  session (getServerUser), panelCookies (per-panel,
                           per-slot cookies), sessionRegistry (single active
                           session + logout tombstone), entitlements (cached staff
                           perms, admin perms, PG feature flags)
    api/                   withAuth, withRateLimit, withErrorHandler, withValidation,
                           withCronAuth
    security/              portalAuth (PIN + lockout), tokens, csp, secrets
    storage/ backup/ export/ email/ monitoring/
    services/              see §5

components/
  ui/                      Design system: button, input, card, drawer, confirm-dialog,
                           bottom-tab-bar, dashboard-kit, skeletons, status-badge, …
  layout/ brand/ auth/ pwa/ notifications/
  owner/                   BedGrid, BedCard, RoomCard, StatsBar, OccupancySummary,
                           AddTenantModal, PropertySetupWizard, PropertySwitcher, …
  join/                    JoinThread (owner⇄resident chat), ConfirmRoomForm
  resident/ tenant/        PG detail drawer, staff rating · pass-portal views
  admin/                   AdminShell (shared bottom bar), AdminSidebar, AdminLogin,
                           AdminPgDetailView, AdminPgManage, AdminPgFeatures, …
  support/                 SupportChat, AdminSupportPanel

hooks/                     useAuth, useOwner (session + selected property),
                           useBeds, useTenants, useAsyncData, useNotifications,
                           useScrolled, useSessionExpiryRedirect
firestore.rules            Server-write-only, owner-scoped reads
firestore.indexes.json     Composite indexes
infra/                     B2 CORS + lifecycle config
scripts/                   bootstrapAdmin, smokeAdminSdk, restore-drill, …
tests/unit/ tests/rules/   Vitest unit tests · Firestore rules tests
mock/                      Mock-data flow tests (`mock/flows/*.flow.test.ts`)
e2e/                       Playwright golden paths (global-setup seeds the emulator)
docs/                      See docs/README.md
```

---

## 4. Roles & Access

| Role | Who | Access |
|---|---|---|
| **Owner** | PG proprietor | Full control of their own account + properties |
| **Staff (Warden)** | Caretaker invited by an owner | Scoped to that owner (custom claim `role:staff, ownerId`). **Per-staff permissions** decide what they can do. Owner-only pages (Billing, Settings, Staff, Utilities) are hidden and blocked server-side. A suspended PG (owner suspended), or the admin turning off the PG's **Staff delegation** feature, blocks its staff too (sign-in, API and live reads). Staff without residents/rent permission never receive residents' names or phones (bed snapshots are redacted). |
| **Resident** | Logged-in resident account | Own app (`/resident/*`): stays, bills, notices, issues, discovery, join requests, reviews. Claim `role:resident`. **Linked to a stay only by `tenants.residentUid`** (see below) — never by phone. |
| **Tenant (pass portal)** | Resident without an account | Hashed token + last-4-phone PIN portal (no login). |
| **Admin** | Platform operator | Custom claim `admin:true` + `admin_users/{uid}`. **Super** admins have every permission and alone manage admins; other admins get granted permissions: `platform.view`, `pg.manage`, `subscriptions.manage`, `support.manage`, `reviews.moderate`, `logs.view`. Every admin action is logged. |

**Per-staff permissions (`lib/constants/permissions.ts`).** Each staff doc carries
an independent `permissions[]`: `collect_rent`, `manage_tenants`, `manage_beds`,
`manage_guests`, `manage_maintenance`, `manage_expenses`, `manage_photos`,
`view_analytics` (and the others listed in `STAFF_PERMISSIONS`). Enforced in
`withAuth({ permission })`; owner bypasses. Staff menus are filtered by
`canAccessPage()` (`lib/constants/navAccess.ts`). Staff can only be invited with an
email that has no other PGPass account (an owner, resident, admin or another PG's
staff is refused).

**Admin per-PG feature flags (`PG_FEATURES`).** `discovery`, `reviews`,
`photo_gallery`, `guests`, `staff`, `analytics`, `maintenance`, `expenses`.
Stored on the owner doc (`features`), **fail-open**, enforced via
`withAuth({ feature })` and directly in services that residents reach
(reviews, discovery). Cached briefly in `lib/server/auth/entitlements.ts`.

### Resident ⇄ stay linking (per stay, never by phone)

A tenant record (a "stay") is shown in a resident's app only when
`tenants.residentUid == <their uid>`. It is set in exactly two ways:

1. **Join-request confirm** — the owner confirms a room for a resident's
   request; `tenantsService.createTenant(..., { joinRequestId })` creates the stay
   with `residentUid` and closes the request **in one transaction**.
2. **Link with pass** — `POST /api/resident/link` with the stay's pass link/token
   **and** its PIN (`residentsService.linkWithPass`, transactional, rate-limited,
   uses the portal lockout). A stay already linked to another account is refused.

A phone number typed at sign-up is contact data only; it grants nothing. Every
resident read (`/api/resident/*`) checks `assertOwnTenant` (residentUid match).
Existing stays created before 2 Dec 2026 have no `residentUid`: those residents
link once with their pass (shown on Home as "Link your stay").

### Join-a-PG flow

```
resident: Discover → PG → "Request to join"        status: pending
owner:    /requests → Accept  (no bed allocated)    status: accepted
both:     private chat thread + call/WhatsApp; agree on room, rent, move-in
owner:    "Confirm room" → pick property/room/bed   status: completed
          → stay created + linked to the resident in one transaction
either:   owner declines (optional reason) / resident withdraws → declined | cancelled
```

At most 5 open requests per resident, one open request per PG. Legacy
`approved` requests read as `completed`. Notifications (in-app) go both ways and
deep-link to `/requests?id=…` (owner) and `/resident/requests?id=…` (resident).

### Sessions (multi-panel, multi-account, single active device)

- **Panels & slots.** Owner/staff, resident and admin panels have separate
  cookies, each with 4 slots (0–3) so one browser can hold several accounts
  (`?pgp_u=<slot>`; `lib/constants/limits.ts`, `lib/server/auth/panelCookies.ts`).
  Every API call carries `X-PGPass-Panel` and `X-PGPass-Slot` from the tab.
- **Expected-uid guard.** Each tab also sends the uid it was rendered for
  (`X-PGPass-Uid`). If that slot's cookie now belongs to another account (signed
  in elsewhere in the same browser), `withAuth` refuses with 409
  `ACCOUNT_SWITCHED` and the tab reloads (at most once per 15 s) instead of
  acting on the wrong account. Downloads use `?pgp_uid=` for the same check.
- **Single active device per account.** Login mints a 7-day httpOnly session
  cookie + a session-id cookie registered on the user doc (`currentSessionId`).
  A newer login (after a "log in here and sign out there?" prompt) supersedes
  older devices → `SESSION_SUPERSEDED` → `/login?kicked=1`. Explicit logout
  revokes refresh tokens and writes a **tombstone** id (`loggedout:<uuid>`) so no
  old cookie re-validates. Admins are exempt (multi-screen consoles).
  Implementation: `lib/server/auth/sessionRegistry.ts`.
- **Idle auto-logout**: admin 15 min · owner/staff 30 min · resident 60 min
  (`IDLE_TIMEOUT_MINUTES`) with a 60 s warning; local storage (`pgpass_*` +
  sessionStorage) is wiped on logout — never server data.
- **Suspension** (admin) ends the owner's and their staff's sessions.

---

## 5. Services (`lib/server/services/`)

| Service | Responsibility |
|---|---|
| `owners` | Owner profile upsert (clamped); plan quotas; due-day / late-fee / notice config; `features` map |
| `ownerAvatar` | Private owner profile photo (B2, ≤1 MB) |
| `properties` | Multi-property. Primary property id == ownerId (lazy); create/list |
| `beds` | Create (single/batch — never overwrites a live bed), list, transactional update/soft-delete; rename/delete blocked while occupied |
| `tenants` | Atomic create (bed + pass token + first bill; optional `joinRequestId` → links `residentUid` + completes the request), soft-delete (7-day undo), restore, move-out settlement; both cancel future bills |
| `rent` | List, create, confirm (per-property receipt #), partial/advance, reverse (audited), reject claim, reminders (SMS/email/WhatsApp), defaulters, bulk confirm; `cancelled` bills are read-only |
| `deposits` | Ledger (installment/deduction/refund); refund lifecycle |
| `expenses` | Operating costs; soft-delete |
| `utilities` | Utility bills: preview, frozen allocations, apply to rent, void (owner-only) |
| `assets` | Room/common-area inventory with append-only history |
| `maintenance` | Resident/portal tickets; owner triage |
| `tasks` · `visitors` · `notices` | Staff tasks · visitor log · notices to residents (in-app + push) |
| `guests` | Short-stay guests (per-night/flat), bed held as `guest` |
| `photos` | Private resident photos (B2 intent/confirm, magic-byte + SHA-256, presigned view URLs); public PG gallery |
| `reviews` | PG reviews (verified + linked stays only) + staff ratings; transactional aggregates |
| `discovery` | Public PG search (listed + `discovery` feature on; case-tolerant city) and PG detail |
| `joinRequests` | Join-a-PG lifecycle + message thread + unread counters (see §4) |
| `residents` | Register (refuses owner/staff/admin accounts), `linkWithPass`, my stays, `assertOwnTenant`, `uidForTenant` / `emailForTenant` (by `residentUid` only) |
| `summary` | Scale-safe dashboard totals via COUNT/SUM aggregations |
| `analytics` · `reports` | Charts data · CSV exports |
| `support` | Owner↔admin live chat |
| `staff` | Invite (claims + setup link), suspend/reactivate, permissions, soft-revoke (tombstones sessions) |
| `subscriptions` | Plan upgrade request + admin approval |
| `notifications` | Legacy `owner_notifications` / `admin_notifications` |
| `userNotifications` | In-app notification centre (`notifications/{id}` per recipient uid) |
| `push` | FCM tokens + `sendToUser` (best-effort) |
| `email` · `gmail` · `residentEmail` · `sms` | Optional delivery channels (no-op unless configured) |
| `adminOverview` · `adminPg` · `adminAccounts` · `adminResidents` · `adminUsers` | Admin: totals + per-PG detail · feature flags · suspend/reactivate · platform residents search · admin users & permissions |
| `systemLogs` | Errors + business/security events for the admin log viewer |

---

## 6. API Routes (`app/api/`)

**Auth:** `POST/DELETE /auth/session`.

**Owner data (owner/staff session):**
- `/owners` `GET PUT` · `/owners/bootstrap` `GET` · `/owners/summary` `GET` · `/owners/avatar` `GET POST DELETE`
- `/owners/gmail` `GET DELETE` · `/owners/gmail/connect` · `/owners/gmail/callback`
- `/owners/join-requests` `GET POST` (list · accept/decline) · `/owners/join-requests/[id]/confirm` `POST` (confirm room → stay) — staff need `manage_tenants`
- `/join-requests/[id]/messages` `GET POST` (owner or the requesting resident)
- `/properties` `GET POST` · `/properties/photos` `GET POST PUT` · `/properties/photos/[photoId]` `DELETE`
- `/beds` `GET POST` · `/beds/[id]` `GET PATCH DELETE` · `/beds/batch` `POST`
- `/tenants` `GET POST` · `/tenants/[id]` `GET DELETE` · `/tenants/[id]/moveout` · `/tenants/[id]/restore` · `/tenants/[id]/transfer` (move to another bed, same stay — owner / staff with Residents) · `/tenants/[id]/rent-revision` (new rent from a month; Residents permission) · `/tenants/[id]/advance` (several months paid at once; Rent permission)
- `/rent` `GET POST` · `/rent/[id]/confirm` · `/partial` · `/reverse` · `/reminded` · `/send-email-reminder` · `/rent/bulk-confirm` · `/rent/send-reminders` · `/rent/defaulters`
- `/deposits/[tenantId]` `GET POST` · `/deposits/refunds` `GET` · `/deposits/refunds/[depositId]` `PATCH`
- `/expenses` `GET POST` · `/expenses/[id]` `DELETE`
- `/maintenance` `GET POST` · `/maintenance/[id]` `PATCH`
- `/utilities` `GET POST` · `/utilities/preview` · `/utilities/[id]` `GET` · `/[id]/apply` · `/[id]/void` (owner-only)
- `/assets` `GET POST` · `/assets/[id]` `GET PATCH DELETE`
- `/tasks` `GET POST` · `/tasks/[id]` `PATCH DELETE` · `/visitors` `GET POST` · `/visitors/[id]/checkout`
- `/notices` `GET POST` · `/notices/[id]` `PATCH DELETE` · `/guests` `GET POST` · `/guests/[id]/checkout`
- `/analytics` `GET` · `/reports` `GET` · `/reports/export` `GET`
- `/staff` `GET POST` · `/staff/[staffUid]` `PATCH PUT DELETE`
- `/billing/upgrade` `POST` · `/flags` `POST`
- `/photos` `GET` · `/photos/[photoId]/url` `GET` · `/uploads/intent` · `/uploads/confirm`
- `/support/messages` `POST PATCH`

Destructive ops (tenant/bed delete, restore, rent reverse) stay owner-only.

**Any signed-in user:** `/notifications` `GET` (`?countOnly=1` for badges) ·
`/notifications/read` `POST` · `/notifications/compose` `POST` (owner → residents) ·
`/push/subscribe` `POST DELETE`.

**Resident (resident session):**
- `/resident/register` `POST` · `/resident/me` `GET` · `/resident/link` `POST` (link a stay with pass + PIN) · `/resident/export` `GET` (DPDP data download)
- `/resident/tenancy/[tenantId]` `GET` · `/issue` `POST` · `/notices` `GET` (all via `assertOwnTenant`)
- `/resident/join-requests` `GET` · `/resident/join-requests/[id]/cancel` `POST` · `/discover/[propertyId]/join` `POST`
- `/reviews` `POST` · `/reviews/staff` `GET POST`

**Tenant pass portal (token + PIN):** `/portal/[token]/unlock` · `/rent/[id]/claim` ·
`/maintenance` (POST) · `/uploads/*` · `/photos/[photoId]/url`.

**Admin (admin claim + per-admin permission):** `/admin/me` · `/admin/overview` ·
`/admin/pg-detail` (pass token only with `pg.manage`) · `/admin/residents` ·
`/admin/accounts` `POST PATCH` · `/admin/claims` · `/admin/subscriptions` `GET POST` ·
`/admin/logs` · `/admin/support` `GET POST` · `/admin/reviews` `PATCH` ·
`/admin/features` `GET PATCH` · `/admin/manage` `POST` (act-as-owner) ·
`/admin/admins` `GET POST` · `/admin/admins/[adminUid]` `PATCH` (super only).

**Public (no auth, rate-limited):** `/discover` · `/discover/[propertyId]` ·
`/reviews` `GET` · `/health` · `/logs` (client error ingest).

**Cron (Bearer `CRON_SECRET`):** `/cron/metrics` (metrics + next month's rent) ·
`/cron/cleanup` (retention) · `/cron/backup` (encrypted backup → B2).

### API wrapper chain

`withErrorHandler` (sanitizes errors, logs to `system_logs`; `ZodError` → 400) →
`withAuth` (cookie for the tab's panel/slot, role, account status, expected uid,
single active session, staff `permission`, PG `feature`, admin permission) →
`withRateLimit` (sensitive tier Firestore-backed; standard tier in-memory) →
`withValidation` (Zod) → handler. Cron routes use `withCronAuth` (timing-safe).
Services re-validate (clamp/whitelist/trim) — they never trust client input.

---

## 7. Data Model (Firestore)

**Multi-tenant rule:** every business doc carries `ownerId`; reads are scoped to
it. `propertyId` defaults to `ownerId` for the owner's **primary** property.

| Collection | Key fields |
|---|---|
| `owners` | name, email, phone, upiId, plan, quotas, `features`, `currentSessionId`, `gmail` (encrypted), `avatarKey` |
| `properties` | pgName, address, floors, rent config, `rentDueDay`, late fee, per-property `nextReceiptSeq`, `city`/`area`/`isListed`, `coverPhotoUrl`, `reviewAgg` |
| `beds` | ownerId, propertyId, room/bed label, `rentAmountPaise`, status, tenant snapshot (`tenantId`), `deletedAt` |
| `tenants` | ownerId, propertyId, bedId, name, phone (contact), `phoneLast4`, email (optional), idProofType, emergency contact, deposit, **`residentUid`** (linked account; set by join-request confirm or pass link), `moveInDate`, `moveOutDate`, `deletedAt` |
| `rent_records` | id=`{tenantId}_{period}`, ownerId, propertyId, period, lineItems, `amountDuePaise`/`amountPaidPaise`, status (`pending`/`verify`/`paid`/**`cancelled`**), dueDate, `receiptNumber` |
| `deposits` | ownerId, propertyId, tenantId, type, amountPaise, `refundStatus` |
| `expenses` · `utility_bills` · `assets` | see services; all soft-delete |
| `maintenance_tickets` · `staff_tasks` · `visitors` · `notices` · `guest_stays` | ownerId/propertyId scoped |
| `movein_photos` | private photo metadata (bytes in B2) |
| `property_photos` | public PG gallery |
| `pg_reviews` · `staff_ratings` | reviews (public get) · staff ratings |
| `support_threads/{ownerId}/messages` | owner↔admin chat |
| `staff` | ownerId, role, accountStatus (active/suspended/revoked), `permissions[]`, `currentSessionId`, `deletedAt` |
| `residents` | uid, name, phone (**contact only — grants no access**), email, `currentSessionId` |
| `join_requests` (+ `/messages`) | propertyId, ownerId, residentId, residentName, residentPhone, message, preferences, status (`pending`/`accepted`/`declined`/`cancelled`/`completed`; legacy `approved`), declineReason, tenantId/bedId/room/bed on completion, `unreadOwner`/`unreadResident`, `lastMessageAt` — **server-only** |
| `notifications` | per-recipient in-app notifications (`recipientUid`, type, title, body, url, read) |
| `push_tokens` | `{sha256(token)}` → uid, token, platform (server-only, not backed up) |
| `admin_users` | role (`super`/`admin`), permissions, accountStatus |
| `subscription_requests` | ownerId, requestedPlan, utrReference, status |
| **Server-only** | `portal_tokens`, `portal_lockouts`, `utr_claims`, `rate_limits`, `idempotency_keys`, `audit_logs`, `metrics`, `admin_notifications`, `owner_notifications`, `support_flags`, `system_logs` |

**Soft-delete everywhere:** staff (revoke), beds, expenses, tenants, assets,
utility bills — never hard-deleted. Hard removals only: the nightly retention
sweep (soft-deleted tenants after **365 days**, `RETENTION_TENANT_DAYS`, together
with their private photos), expired
tokens/lockouts/rate-limit docs, and PG gallery photo deletes.

**Rent status lifecycle:** `pending → verify → paid` (UTR claim → owner confirm
→ per-property receipt number). Paid can be reversed (audited). Bills of a stay
that is moved out or soft-deleted become **`cancelled`** (append-only; restore
re-opens them). Cancelled bills are excluded from dues, reminders and totals.

---

## 8. Features

**Home (owner `/dashboard`)** — headline stats (each tile links to its page:
This Month → `/beds?status=paid`, Pending Dues → `/beds?status=pending`, etc.),
occupancy summary, overdue + pending-refunds banners, join-request banner,
quick actions.

**Rooms & Beds (`/beds`)** — bed grid by floor/room (windowed), filters via
`?status=` and `?bed=<id>` (opens that bed), add tenant, mark paid / partial /
verify proof / reverse, vacate, WhatsApp reminder queue, bank-CSV reconciliation,
month navigator, bulk "Mark All Paid" (confirm), per-resident documents & photos.
Staff who can't read resident/rent data see the beds without amounts.

**Join requests (`/requests`, resident `/resident/requests`)** — see §4.

**Notices** — belong to the PG selected in the property switcher; delivered
(in-app, push, email) only to residents living in that PG now (moved-out
residents excluded), and room-scoped within that PG.

**Rent amount** — the rent agreed at move-in is stored on the stay
(`tenants.rentAmountPaise`); every monthly bill uses it. Editing an occupied
bed's rent revises the occupant's rent too.

**Rent & money** — direct UPI (QR + copy, 0% fee), proration & line items,
partial/advance, due-day, late fee + defaulter aging, HRA PDF receipts, deposit
ledger with refund workflow.

**Reminders** — SMS (tenant phone) and email (stay email, else the linked
resident's) when configured, from the owner's Gmail if connected; otherwise
the free WhatsApp prefilled-message flow.

**Notifications** — in-app centre for every role (bell + `/notifications`
pages) with deep links; optional FCM push for rent confirmed, maintenance
updates, notices, plan approval (`docs/PUSH-NOTIFICATIONS.md`).

**Guests, visitors, tasks, notices, inventory, utilities, expenses,
analytics, reports** — one page each in the owner console.

**Residents (`/tenants`)** — searchable directory, CSV export, pass links,
soft-delete with 7-day undo, move-out settlement. Tapping a resident opens their
bed in Rooms & Beds.

**Properties** — many PGs per owner; property switcher; receipts per property.

**Staff** — invite, suspend/reactivate, soft-revoke, per-staff permissions,
average resident rating.

**PG gallery, discovery & reviews** — public categorized photos; public
directory of listed PGs (Settings → Public Listing ON + `discovery` flag);
verified reviews and staff ratings.

**Resident app** — Home (my stays, link a stay with pass, download my data),
Discover, Requests (status, chat, call/WhatsApp, withdraw), Alerts, stay page
(rent & bills, deposit, notices, raise issue, review).

**Tenant pass portal** — PIN unlock (lockout), dues, UPI pay, UTR + proof,
receipts, deposit, raise issue.

**Admin console** — separate pages: Dashboard (2-per-row tiles, each linking to
its page), PG Directory (`/admin/pgs`, search incl. by plan; each row shows the plan,
beds used / plan limit and a near-expiry warning) → per-PG detail
(`/admin/pgs/[ownerId]`: owner, plan tile, staff, history, act-as-owner, feature flags,
suspend), Residents (platform search), Upgrade Requests, System Logs (Inspect
drawer), Owner Support chat, Admins (super only). Optional separate admin host
(`ADMIN_HOST`).

**Billing** — Free / Growth / Pro via UPI + admin approval (or rejection with a
reason). One pending request per owner; a UTR can't be reused. Paid plans: in-app
reminders 7 days and 1 day before the end date, 7 days' grace after it, then the
account moves to Free limits (nothing deleted; nothing new above Free until
renewed) — `subscriptionsService.runExpiryJob`, run by the nightly metrics cron.

---

## 9. Security

- **Server-only writes**; owner-scoped reads in rules. Owner-scope reads do
  **not** include admins (admins read through the API); staff reads require the
  owner's PG to be active.
- **Tenant isolation** in rules + services; services re-check `ownerId` on every
  id-addressed read/write.
- **Resident isolation** — per-stay `residentUid` only (§4); phone never links.
- **Account docs** — `owners/{uid}` and `staff/{uid}` are readable only by that
  account (they hold session ids; the owner doc the encrypted Gmail token).
- **Admin live reads** follow per-admin permissions in the rules (`adminHas()`):
  support chats need `support.manage`, upgrade requests `subscriptions.manage`,
  the audit log `logs.view`.
- **Layered authorization** in `withAuth`: panel/slot cookie → expected uid →
  role → account status → single active session → staff permission → PG feature
  → admin permission.
- **Sessions** — logout tombstone, supersede on new login, idle logout,
  suspension ends sessions (§4).
- **Portal auth** — 256-bit tokens (hashed), constant-time PIN, lockout; the
  attempt is reserved in a transaction (no parallel-guess bypass).
- **Data minimization** — no Aadhaar/PAN numbers; ID proof is a sighted type.
- **Storage** — private photos via 5-min presigned URLs (staff need the right
  permission; admins need `pg.manage`); gallery photos public-read by design;
  magic-byte + SHA-256 checks; locked B2 CORS (`docs/B2-CORS-SETUP.md`).
- **Public endpoints** expose only public-safe fields.
- **Headers** — CSP with nonce (Report-Only in dev/staging), HSTS,
  X-Frame-Options DENY, nosniff.
- **Rate limiting** — Firestore-backed for sensitive/public endpoints.
- **Logging** — PII-redacted; errors + business/security events in one
  `system_logs` stream (admin → System Logs).
- **Backups** — nightly AES-256-GCM encrypted export to B2 (`docs/runbook.md` §3).

---

## 10. Operations

- **Cron** — `.github/workflows/cron.yml`; each schedule runs only its own job:
  metrics 00:30 IST, backup 02:00 IST, cleanup 03:00 IST; manual dispatch picks
  one job. Needs repo secrets `APP_URL` and `CRON_SECRET`. Jobs are **resumable**
  (8 Dec 2026): each call works ≤ 20 s, keeps progress + a lease in `job_runs/*`
  (`lib/server/jobs/jobRun.ts`) and answers `done: false` until finished; the
  workflow calls again (max 40). Spark daily budgets in `lib/constants/limits.ts`:
  billing (`rentGeneration.service.ts`: full pass once per month, then incremental
  by `updatedAt`) 15k reads, rolling backup 15k reads, cleanup 8k deletes.
- **Rent over time** — `lib/rentPlan.ts`: a stay has `rentAmountPaise` (now), at most one
  `scheduledRent` (future revision) and an append-only `rentHistory`; `rentForPeriod()` is
  what every bill writer uses. Advance months are PAID bills with `prepaid: true`.
- **Account deletion** — `accountDeletion.service.ts`: resident self-delete is soft
  (Auth disabled, `deletedAt`, 30-day `restoreUntil`); owner closure is a request to
  the admin (`owners.closureRequest`). Routes: `POST /api/resident/account/delete`,
  `POST|DELETE /api/owners/closure-request`.
- **Mess menu** — `mess_menus/{propertyId}` (server-only; previous version kept on
  the doc). `GET|PUT /api/mess-menu?propertyId=` (PUT owner only),
  `GET /api/resident/tenancy/[tenantId]/menu`.
- **One current stay per resident account** — an app account may have many past stays but only one
  without a move-out date; `TenantsService.assertNoOtherOpenStay` runs inside the join-confirm and
  pass-link and restore transactions (409 `OPEN_STAY_EXISTS`). The old PG records the move-out first (it frees the bed at once).
- **Demo data** — `seed/` (`npm run seed -- --target=emulator|dev|staging`) builds a realistic dataset through
  the production services only; never imported by the app. See `seed/README.md`.
- **House rules & terms** — `lib/houseRules.ts` (default catalogue, timings, `ruleLines`),
  `houseRules.service.ts`, `house_rules/{propertyId}` (server-only, versioned, previous kept).
  Owner edits in Settings (`GET|PUT /api/house-rules?propertyId=`); shown on the public PG
  page; **a join request must carry `acceptedRulesVersion` = current version**
  (`RULES_NOT_ACCEPTED` otherwise) and the stay inherits it (`tenants.rulesAcceptance` +
  history). Residents accept new/changed versions in the app
  (`GET|POST /api/resident/tenancy/[tenantId]/rules`) or on the pass page
  (`POST /api/portal/[token]/rules`, pass + PIN; rules also in the unlock payload).
- **Free-plan quota** — Firestore `RESOURCE_EXHAUSTED` → HTTP 503 `SERVICE_BUSY`
  with a friendly message (`withErrorHandler`). Browser errors are de-duplicated and
  folded into one `system_logs` doc per error per hour (`recordClientLog`).
- **Local dev** — Firebase emulators (Auth + Firestore, project `demo-pgpass`)
  + dev server on **port 5000** (`npx next dev -p 5000 -H localhost`; on macOS
  AirPlay holds `*:5000`, so bind localhost).
- **Env** — `.env.{development,staging,production}` from the `*.example`
  templates; validated by `lib/env.ts`. Admin host: `ADMIN_HOST` (comma list
  allowed; Vercel deployment/branch URLs of the admin deployment match too).
- **Deploy** — `firebase deploy --only firestore:rules,firestore:indexes` with
  every release that touches rules/indexes; checklist in `docs/runbook.md` §4.
- **Quality gates** — `npm run typecheck`, `npm run lint`, `npm test`,
  `npm run test:rules`, `npm run test:e2e` (local stack), `npm run build`.

---

## 11. Conventions for Contributors / Agents

- New mutation? Add a **service method** + an **API route** in the wrapper chain.
  Never write to Firestore from the browser.
- New collection/field queried by more than `ownerId` equality? Add a
  **composite index** and a **rule**; classify the collection in
  `tests/rules/collections.ts` (the suite fails otherwise) and in the backup
  lists (`lib/server/backup/format.ts`).
- New owner page? Add it to `PROTECTED_PREFIXES` in `proxy.ts`, to the
  OwnerShell nav, and its rule to `STAFF_PAGE_ACCESS` (a unit test enforces it).
- Overlays (sheets, drawers, dialogs) lock page scroll with
  `lockPageScroll()` (`lib/client/scrollLock.ts`) — never set `body.style` directly.
- Never link a resident to data by phone; use `residentUid`.
- Money in **paise**. Dates `YYYY-MM-DD`, shown DD/MM/YYYY. Period `YYYY-MM`.
- Heavy client libs must be **dynamically imported**.
- User-facing errors are human and actionable; never leak infra details.
- After changes: typecheck + lint + tests + build. Log bugs in `docs/ISSUES.md`.
