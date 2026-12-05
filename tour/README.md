# App tour — click through the whole app on realistic mock data

One command starts everything, loads a realistic dataset into the local Firebase
emulators, and drives a real Chrome through **every panel, page, link and main
flow** — moving the cursor, typing into fields and clicking buttons like a
person. It runs headless in the background by default; add `--headed` to watch.

```bash
npm run tour                        # full tour, headless (≈10–15 min the first time)
npm run tour -- --headed --slow     # watch it in a browser window at human pace
npm run tour -- --only=owner,admin  # just some panels (dependencies are added)
npm run tour -- --seed-only --keep  # only load the mock data and leave the app running
```

Options: `--headed` · `--slow` · `--keep` (leave emulators/app running) ·
`--seed-only` · `--no-video` · `--open` (open the report, macOS) ·
`--only=public,owner,staff,resident,join,admin,mobile` · `--port=5000`.

Needs: Node, the Firebase CLI (`firebase`) with Java 11+, and Google Chrome.

## What it does

1. Starts the Auth + Firestore emulators (project `demo-pgpass`) if they aren't running.
2. Starts the app on `http://localhost:5000` if it isn't running — with email, SMS
   and Gmail sending switched off. If your own dev server is already running there,
   it reuses it and seeds into whatever project that server uses.
3. Seeds the mock data (`tour/seed.ts`), then runs the tour (`tour/NN-*.tour.ts`).
4. Writes the results and stops whatever it started (unless `--keep`).

## Results (`tour-results/`, git-ignored)

| File | What |
|---|---|
| `summary.md` | Totals per panel, **every problem found** (with the page and a screenshot), and the full list of pages, links and flows checked |
| `report/` | Playwright HTML report with a **video of every test** and traces of failures — `npx playwright show-report tour-results/report` |
| `screens/<panel>/` | A screenshot of every page and step |
| `credentials.md` | The mock logins and pass links, to sign in yourself |
| `node_modules/.cache/pgpass-tour/logs/` | Emulator and app server output (only when the runner started them; kept outside the project so the dev server doesn't watch its own log) |

A step **fails** when the page crashes, shows an error / "Couldn't load" / 404
screen, an API call returns 5xx, a link bounces a signed-in user to the sign-in
page, or a flow can't finish. 4xx API responses and console errors are
**warnings**. The tour never stops at the first problem — it records it and moves on.

## The mock data (`tour/data.ts`)

A snapshot of two running PGs "as of today" — rent periods, due dates, move-in
dates and overdue ages all follow the real calendar, and the same day always
produces the same data.

- **Sri Sai Comforts Gents PG**, HSR Layout, Bengaluru (owner Ramesh Gowda, Growth
  plan): 24 beds over 3 floors (1/2/3-sharing, some AC, one bed under repair),
  20 residents with up to 6 months of rent history — paid by UPI (12-digit UTRs)
  or cash, awaiting verification, part-paid, due, and overdue from last month —
  deposits, a moved-out resident with a pending refund, BESCOM/BWSSB/Airtel/salary/
  grocery expenses, maintenance tickets in every state, notices, today's visitors,
  warden tasks, room inventory, a review and a staff rating, and a support chat.
- **Sri Sai Comforts Annexe**, Koramangala — a second property (property switcher).
- **Lakshmi Ladies Hostel**, Madhapur, Hyderabad (owner Lakshmi Narayanan, Free
  plan) — a separate PG with a pending Growth upgrade for the admin to approve.
- Accounts: super admin, a support-only admin, both owners, a warden, and four
  resident app users — one with a stay, one with a pending join request, one
  mid-conversation with the owner, one at the other PG.

Emails use the reserved `example.com` domain; every id starts with `tour-`. The
seed refuses non-local emulator hosts and only deletes `tour-*` data, so the e2e
suite's data and your own dev data are never touched.

## What the tour covers

| File | Panel | Covers |
|---|---|---|
| `00-public` | Signed out | Landing, privacy, terms, both sign-in pages and every link on them, 404 page; resident pass: wrong PIN, unlock, report a UPI payment |
| `10-owner` | Owner | Sign in; every sidebar page; every link on 13 pages (and the pages they lead to); assign a walk-in to a vacant bed, approve a UPI payment, mark cash paid, status filters, resident search, accept a join request + chat, publish a notice, work a ticket, add an expense, log a visitor, add a task, add inventory, guest check-in form, support chat, switch property, CSV export |
| `20-staff` | Warden | Menu shows only allowed pages; every allowed page + link; owner-only pages refuse |
| `30-resident` | Resident | Every resident page + link; stay page; raise an issue; update the review; Discover; reply in the owner chat; **sign up a new resident and link their stay with pass + PIN** |
| `40-join-flow` | Resident ⇄ owner | Two windows at once: sign up → Discover → request → owner accepts → chat → owner confirms a bed → stay appears in the resident's app |
| `50-admin` | Admin | Every console page + link; open a PG; resident search; inspect a log; reply to support; approve an upgrade; limited admin sees only allowed pages |
| `60-mobile` | All, phone size | Every bottom tab, Quick Actions item and More-menu entry; the menu sheet scrolls without moving the page; pages open at the top and aren't left scroll-locked |

To add a flow, use the helpers in `tour/kit.ts` (`flow`, `tap`, `typeInto`,
`checkpoint`, `auditLinks`) so it gets the cursor, the health checks and a line
in the summary.

## Troubleshooting

- **Pages keep reloading by themselves** (the sign-in form clears, "Checking admin credentials…"
  forever): the dev server's cache is out of step — usually after running `npm run build` while a
  `next dev` cache existed. Stop the app, delete `.next/dev`, start again (`npm run tour` does the
  start for you).
- **Every test fails at once with "ffmpeg" in the error**: videos need Playwright's ffmpeg —
  `npx playwright install ffmpeg`, or run with `--no-video`. The runner checks this and turns videos off
  with a hint.
- **"Another next dev server is already running"**: only one `next dev` can run per folder. Stop it, or
  start it yourself on port 5000 against the emulators and the tour will reuse it.

