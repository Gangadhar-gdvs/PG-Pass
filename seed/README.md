# Demo seed: realistic data for dev / staging in one command

```bash
npm run seed -- --target=dev                     # project + app URL from .env.development
npm run seed -- --target=staging --yes           # project + app URL from .env.staging
npm run seed                                     # local emulator (uses .env.development values)
npm run seed -- --target=staging --yes --no-wipe # keep the previous demo seed
npm run seed -- --target=staging --yes --env-file=.env.staging.qa   # another env file
```

**Where the values come from: nothing is hardcoded.**

1. Variables set on the command line win:
   `NEXT_PUBLIC_APP_URL=https://staging.your-domain.in npm run seed -- --target=staging --yes`
2. Then the target's env file (`.env.development`, `.env.staging`, or `--env-file`).
3. Emulator hosts, if not set, come from this project's `firebase.json` ports.

`NEXT_PUBLIC_APP_URL` (every pass link and login link) and `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
are required; the run stops with a clear message instead of guessing. A deployed
project needs an `https` URL (`--allow-http` to override) and `--yes`. `SEED_EMAIL_DOMAIN`
can also go in the env file.

Logins, passwords and resident pass links are written to
`seed/output/credentials-<target>-<project>.md`, with links on that deployment's URL.
That file is git-ignored; keep it private.

## How it works (production code only)

The dataset in `seed/data/` is plain data, **one file per role**:

| File | What |
|---|---|
| `data/owners.ts` | 8 owners, 12 PGs (rooms, beds, house rules, mess menus), expenses, inventory, notices, utility bills, support chats, plan states |
| `data/residents.ts` | 18 resident app accounts, ~186 stays (named + generated), join requests, tickets, reviews, warden ratings |
| `data/staff.ts` | 6 wardens (different permissions, one suspended) and their tasks, visitors and guests |
| `data/admins.ts` | 5 platform admins (super, limited, suspended) and browser error reports |

`seed/run.ts` turns that into app state **only through the production services**
(`lib/server/services/*`). These are the same functions the API routes call, so every
record passes the same validation, quotas, transactions, receipt numbering, audit
logs, events and in-app notifications. For example: owners onboard, admins approve
upgrades, beds are added in batches, residents are added or join through requests,
bills are raised and paid or reported, the nightly plan-expiry job runs, and admins
suspend or moderate. The app never imports `seed/`.

Steps that happen outside the app in real life, marked `SEED-ONLY` in the code:

1. Firebase Auth logins: each account gets its own strong random password (14
   characters: upper, lower, digit and symbol), regenerated on every run.
2. The first super admin, created exactly as `scripts/bootstrapAdmin.ts` does it.
3. "Time travel" for plan dates: a plan's end date is moved into the past, then the
   real nightly expiry job sends the reminders and does the downgrade.
4. Wiping the previous demo seed: only accounts found by their ids, their emails, or the
   manifest `job_runs/demo_seed`, plus their data. Nothing else is touched.

After seeding, `seed/verify.ts` checks isolation through the production read services
and **fails the run** if any check fails:

- every email and every password is unique (except one deliberate same-password pair);
- each resident's app shows only their own stays; no account has two current stays;
- two residents named "Priya Sharma" with **the same password** can't open each other's stay;
- two pass-only "Amit Kumar" brothers sharing **one phone (same PIN)**: each pass opens only its own stay;
- no owner can open another owner's residents, bills or beds (every pair is tried);
- every bill and occupied bed points to a resident of the same owner.

## What the data covers

| Owner | Case |
|---|---|
| Mahesh Gowda | Pro (ends in 5 days → reminder), **3 PGs**: HSR (rules v2, menu), unlisted Koramangala annexe, **110-bed** Whitefield co-living (96 residents); 3 wardens incl. a suspended one |
| Padmavathi Rao | Growth, **2 ladies' hostels**, rules v2 (Sneha must re-accept), pending Pro upgrade |
| Faizan Qureshi | Free, PG **full at the 20-bed limit**, rejected upgrade (wrong UTR), closure request withdrawn |
| Anitha Krishnan | Growth **ended 3 days ago (grace)**, admin turned staff access **off** |
| Vikram Malhotra | Growth ended 12 days ago → **downgraded to Free** with 22 residents (above the limit) |
| Sourav Banerjee | Free, **brand new**: empty PG, nothing set up (empty states) |
| Deepak Sharma | **Suspended** by an admin (hidden from search) |
| Kavya Hegde | Growth, 2 PGs, one **hidden from discovery** by an admin, **account closure requested** |

**Residents are real app users.** Every resident account signs up exactly as the app's sign-up
does (`residentsService.register`). Three found their PG by searching Discover, accepted its house
rules, sent a join request, and the owner approved it, chatted and confirmed a room
(`joinRequestsService`). Others were added by their PG and linked the stay in the app with their
pass + PIN. One has a pending request, one an accepted request with an ongoing chat, one a
declined and one a cancelled request, and one has just signed up with nothing yet. The
credentials file has a "How they got their stay" column for each.

Residents cover: paid by UPI or cash, payment awaiting verification, part-paid,
pending, two months overdue + reminded, advance (3 months prepaid), scheduled rent
increase, bed move, removed by mistake (7-day undo), moved out (refund pending / paid),
moving out at month end + already booked elsewhere from the 1st, joined through a
request, linked by pass + PIN, accepted old / current house rules, deleted their own
account, living at a suspended owner's PG. Join requests are pending, accepted with a
chat, declined and cancelled. Tickets are open, in progress and resolved. Notices
cover all, residents, staff, room-scoped, pinned, expiring and removed. Utility bills
are applied, pending and voided. Reviews include one hidden by an admin.

Everything is dated relative to the day you run it (IST): move-ins months ago, this
month's dues, overdue last month, so it always looks current.

## Realism and safety

- UIDs are 28-character Firebase-style ids. Records, bed ids, pass tokens and receipt
  numbers are made by the app itself. UTRs are 12 digits. Phones are 10-digit Indian mobiles.
- Emails use the formats real people choose (`rohitmalviya1997`, `karthik_nair`) on the
  reserved **`example.com`** domain. A real `@gmail.com` address would belong to a stranger,
  and a "forgot password" on staging would email them. Set `SEED_EMAIL_DOMAIN` to a
  domain you own if you want those mails.
- During a seed run every email, SMS and Gmail sender is switched off.
- It refuses any project whose id contains `prod` or matches `.env.production`. A real
  project needs `--yes`.
- Spark free plan: a run writes roughly 3–5k documents (limit 20k writes/day). A re-run
  first deletes the previous seed (about 2.5k deletes).
