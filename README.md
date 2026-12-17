<div align="center">

<img src="docs/readme/hero.svg" alt="PGPass — PG & hostel management, made easy" width="100%"/>

<br/>

[![Next.js 16](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs&logoColor=white)](https://nextjs.org)
[![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Firebase](https://img.shields.io/badge/Firebase-Spark%20(free)-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind-v4-38BDF8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![PWA](https://img.shields.io/badge/PWA-mobile--first-7C3AED)](#)

**[Product tour](#-product-tour)** · **[Features](#-features)** · **[How it works](#-how-it-works)** · **[Quick start](#-quick-start)** · **[Docs](#-documentation)**

</div>

---

## 🏠 What is PGPass?

PGPass is a **mobile-first web app for Indian PG and hostel owners**. It runs the whole
business from one place: rooms and beds, residents, rent, deposits and staff. Residents
get their own app to find a PG, pay rent and raise issues. Even residents who never
install anything can use a private **pass link with a PIN**.

Rent goes **straight to the owner's bank over UPI**. There is no payment gateway and no
commission, and the core of the app runs on free tiers (**₹0**).

<table>
<tr>
<td width="33%" valign="top">

### 🧑‍💼 Owners & wardens
A live view of every bed, who owes what, and what needs attention today: rent,
join requests, maintenance, guests and refunds.

</td>
<td width="33%" valign="top">

### 🧑‍🎓 Residents
Find a PG, accept its house rules and request to join. Then pay rent over UPI,
read notices and the mess menu, and raise issues, from the app or a pass link.

</td>
<td width="33%" valign="top">

### 🛡️ Platform admins
Every PG on the platform, plan upgrades, owner support chat, review moderation,
system logs, and admins with fine-grained permissions.

</td>
</tr>
</table>

---

## 🎬 Product tour

<div align="center">

<img src="docs/readme/tour-desktop.svg" alt="PGPass owner and admin product tour" width="92%"/>

<br/><br/>

<img src="docs/readme/tour-phone.svg" alt="PGPass on phones — owner, resident app, resident pass, discovery" width="78%"/>

<sub>Real screens from the app running on the demo dataset (<code>npm run seed</code>). Regenerate with <code>npm run readme:assets</code>.</sub>

</div>

<details>
<summary><b>📸 Screenshot gallery</b> (click to open)</summary>
<br/>

| Owner — Home | Owner — Rooms & Beds |
|:---:|:---:|
| <img src="docs/readme/owner-home.jpg" alt="Owner home" width="100%"/> | <img src="docs/readme/owner-beds.jpg" alt="Rooms and beds" width="100%"/> |
| **Owner — Residents** | **Owner — Analytics** |
| <img src="docs/readme/owner-residents.jpg" alt="Residents" width="100%"/> | <img src="docs/readme/owner-analytics.jpg" alt="Analytics" width="100%"/> |
| **Owner — House rules & timings** | **Admin — Platform dashboard** |
| <img src="docs/readme/owner-house-rules.jpg" alt="House rules editor" width="100%"/> | <img src="docs/readme/admin-home.jpg" alt="Admin dashboard" width="100%"/> |

| Resident app | Resident pass (no app) | Find a PG | Owner on phone |
|:---:|:---:|:---:|:---:|
| <img src="docs/readme/phone-resident-stay.jpg" alt="Resident stay" width="100%"/> | <img src="docs/readme/phone-pass.jpg" alt="Resident pass" width="100%"/> | <img src="docs/readme/phone-resident-discover.jpg" alt="Discover" width="100%"/> | <img src="docs/readme/phone-owner-home.jpg" alt="Owner phone" width="100%"/> |

</details>

---

## ✨ Features

<table>
<tr>
<td width="50%" valign="top">

#### 🛏️ Rooms, beds & residents
- Live bed grid, filtered by floor, sharing, AC and rent status
- Add residents, **move them to another bed**, move out with a deposit settlement
- Multiple PGs per owner with a property switcher. Large PGs (500+ beds) are fully live
- **One current stay per resident account**, enforced everywhere

#### 💰 Rent & money
- Direct UPI (QR + copy), cash and bank transfer, with **0% commission**
- Bills raised every month automatically; part payments, reversals, bulk confirm
- **Rent revision** from a chosen month and **advance rent** for several months, each with receipts
- 12-digit UTR de-duplication, deposit ledger and refunds, HRA PDF receipts
- Utility bill split (equal or by days stayed), expenses, analytics, CSV reports

</td>
<td width="50%" valign="top">

#### 🤝 Residents & joining
- **Discover**: search PGs by city or area and read reviews and house rules
- **House rules & timings**: owners pick from common rules and add their own. Residents
  must accept them before joining, and again whenever they change
- Request to join → owner accepts → chat → room confirmed → the stay appears in the app
- **Resident pass**: a private link + PIN works without an account
- Weekly **mess menu**, notices, maintenance tickets, reviews, data export, self-delete

#### 🛡️ Operations & safety
- Wardens with per-feature permissions, visitors, guests, tasks, room inventory
- Server-only writes, strict tenant isolation, single active device, idle logout
- Soft delete everywhere, plus an append-only audit log
- Nightly jobs that resume where they stopped, within the free plan's limits; encrypted rolling backups

</td>
</tr>
</table>

---

## 🔄 How it works

```mermaid
sequenceDiagram
    autonumber
    participant R as Resident
    participant O as Owner
    participant A as PGPass
    R->>A: Signs up, finds a PG in Discover
    R->>A: Accepts the house rules, requests to join
    A-->>O: New join request
    O->>R: Accepts, chats, confirms a room
    A-->>R: Stay appears in the app (+ pass link and PIN)
    loop Every month
        A-->>R: Rent bill raised
        R->>O: Pays over UPI (12-digit UTR)
        O->>A: Confirms payment, receipt issued
    end
```

<details>
<summary><b>🧱 Architecture</b></summary>
<br/>

```mermaid
flowchart LR
    subgraph Browser["Browser / PWA"]
      UI["Owner · Resident · Admin · Pass"]
    end
    subgraph Server["Next.js 16 server"]
      API["API routes<br/>auth → rate limit → validation"]
      SVC["Services<br/>(business rules, transactions)"]
    end
    UI -- "reads (live, owner-scoped)" --> FS[(Cloud Firestore)]
    UI -- "every write" --> API --> SVC --> FS
    SVC --> AUTH[[Firebase Auth]]
    SVC --> B2[(Backblaze B2<br/>private photos · backups)]
    GH["GitHub Actions cron"] -- "nightly jobs" --> API
```

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) · React 19 · TypeScript (strict) |
| Styling | Tailwind CSS v4 · Lavender Glass design system |
| Auth & data | Firebase Auth · Cloud Firestore (Spark free plan) |
| Files | Backblaze B2 (S3 API): private photos, encrypted backups |
| Validation & tests | Zod · Vitest · Firestore rules tests · Playwright |

**Rules the code follows:** only the server writes · money in integer paise · never
hard-delete business data · every query scoped to the signed-in owner · ₹0 mandatory cost.

</details>

---

## 🚀 Quick start

```bash
npm install
cp .env.development.example .env.development     # fill in your Firebase config

# local stack
firebase emulators:start --only auth,firestore --project demo-pgpass
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass NEXT_PUBLIC_APP_URL=http://localhost:5000 \
  npx next dev -p 5000 -H localhost              # → http://localhost:5000
```

### 🌱 Realistic demo data in one command

```bash
NEXT_PUBLIC_APP_URL=http://localhost:5000 NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass npm run seed
npm run seed -- --target=staging --yes           # your staging project (reads .env.staging)
```

This creates 8 owners, 12 PGs (one with 110 beds), about 186 stays, residents, wardens and admins
in every real-life state. It is built **only through the app's own services**, then checked for
data isolation. Logins and pass links are written to `seed/output/` (git-ignored). The seed never
runs on production. More in **[seed/README.md](seed/README.md)**.

### ✅ Quality gates

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

<details>
<summary><b>🧪 All test suites</b></summary>
<br/>

| Suite | Command | Needs |
|---|---|---|
| Unit (`tests/unit`) | `npm test` | nothing |
| Firestore rules (`tests/rules`) | `npm run test:rules` | Firebase CLI (boots its own emulator) |
| Service flows on the emulator (`mock/`) | `npm run mock:running` | emulator running |
| End-to-end golden paths (`e2e/`) | `npm run test:e2e` | the local stack above |
| **App tour**: every page, link and flow ([tour/README.md](tour/README.md)) | `npm run tour` | nothing (starts its own stack) |
| Backup → restore drill | `npm run restore:drill` | emulator running |
| README images | `npm run readme:assets` | local stack + `npm run seed` |

Playwright uses the system Chrome (no browser download). Each suite seeds and cleans only its
own data, so they can share one emulator.

</details>

<details>
<summary><b>☁️ Deploying</b></summary>
<br/>

1. Deploy Firestore **rules and indexes** with every release that changes them:
   `firebase deploy --only firestore:rules,firestore:indexes`
2. Set the hosting environment variables from `.env.production.example`.
3. **Nightly jobs (GitHub Actions):** add the repository secrets **`APP_URL`** (your deployed URL)
   and **`CRON_SECRET`** (the same value as on the deployment). Until both are set, the scheduled
   workflow skips its jobs instead of failing.
4. The full checklist is in **[docs/runbook.md §4](docs/runbook.md)**.

</details>

<details>
<summary><b>📂 Project structure</b></summary>
<br/>

```
app/            Routes + API (owner · resident · admin · pass portal)
components/     Design system + feature components
lib/server/     Server-only: services, auth, security, jobs, storage, backup
lib/            Shared rules: rent plan, house rules, mess menu, validation, constants
hooks/          useAuth · useOwner · useBeds · useTenants · useAsyncData …
seed/           One-command realistic demo data (production services only)
tests/  mock/  e2e/  tour/     Unit · rules · service flows · golden paths · full app tour
docs/           Architecture, design system, runbook, audits (see docs/README.md)
```

</details>

---

## 📖 Documentation

| | |
|---|---|
| 🧭 **[docs/README.md](docs/README.md)** | Index: which doc covers what |
| 🏗️ **[architecture-spec.md](docs/architecture-spec.md)** | What exists today (source of truth) |
| 🎨 **[design-system.md](docs/design-system.md)** | Tokens, components, navigation |
| 🛠️ **[runbook.md](docs/runbook.md)** | Incidents, backup & restore, deploy checklist, support playbook |
| 🔐 **[data-inventory.md](docs/data-inventory.md)** | DPDP personal-data map |
| 📈 **[AUDIT-2026-12-08-SCALE.md](docs/AUDIT-2026-12-08-SCALE.md)** | Scale & free-plan audit, capacity, roadmap |
| 🐞 **[ISSUES.md](docs/ISSUES.md)** | Issue & fix log |

> **[AGENTS.md](AGENTS.md)**: mandatory engineering rules for every contributor and AI agent.

---

<div align="center">

<sub>Built for Indian PG owners: dependable, mobile-first, and free at its core. 🇮🇳</sub>

</div>
