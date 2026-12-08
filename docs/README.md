# PGPass docs — index

Start with **`AGENTS.md`** (repo root): the mandatory engineering rules. Then use
this table to find the right document. "Current" docs describe the app as it is
today and must be updated with every change they cover.

| Doc | What it's for | Kind |
|---|---|---|
| [architecture-spec.md](architecture-spec.md) | What exists today: stack, folders, roles, sessions, join flow, services, API routes, data model, security, operations | **Current — source of truth** |
| [design-system.md](design-system.md) | UI tokens, components, page anatomy, navigation (bottom bar, More menu, overlays, links) | **Current** |
| [runbook.md](runbook.md) | Incident response, DPDP erasure, backup & restore drill, **deploy checklist**, support playbook | **Current** |
| [data-inventory.md](data-inventory.md) | DPDP personal-data map: what is stored, who sees it, how long | **Current** |
| [PUSH-NOTIFICATIONS.md](PUSH-NOTIFICATIONS.md) | Optional FCM web push: setup, how it works, triggers, adding one | **Current** |
| [B2-CORS-SETUP.md](B2-CORS-SETUP.md) | Fix "upload blocked by storage": the B2 bucket CORS rule (configs in `infra/`) | **Current (ops)** |
| [ISSUES.md](ISSUES.md) | Running issue & fix log, newest sections at the bottom; open items marked ⚪/🟡 | **Log — append every bug** |
| [AUDIT-2026-12-08-SCALE.md](AUDIT-2026-12-08-SCALE.md) | Scale + Spark free-plan audit: volume limits, resumable nightly jobs, soft deletes, bed transfer, capacity of the free plan, roadmap gaps | Report (8 Dec 2026) |
| [AUDIT-2026-12-01.md](AUDIT-2026-12-01.md) | Full phased audit (P0–P3) and fix results; later rounds point to ISSUES.md | Report (1 Dec 2026) |
| [product-blueprint.md](product-blueprint.md) | Product principles, scope, test matrix. Principles only — its Cloudflare/D1/Vite stack is **not** used | Reference |
| [EXPLORATION-FINDINGS.md](EXPLORATION-FINDINGS.md) | 27 Nov exploration and its fixes | Historical |
| [multi-property-plan.md](multi-property-plan.md) | Design note for multi-property (shipped) | Historical |
| [New_issues.md](New_issues.md) | The owner's raw issue report, with a status table on top | Historical (all resolved) |
| `screenshots/` | The four reference screens the design system was sampled from | Assets |

## Where to look for…

- **How a resident gets their stay in the app** → architecture-spec §4 "Resident ⇄ stay linking" and "Join-a-PG flow".
- **Sessions, several accounts in one browser, idle logout** → architecture-spec §4 "Sessions".
- **Which API route does X, and who may call it** → architecture-spec §6.
- **Adding an owner page** → architecture-spec §11 (proxy prefix, nav, staff page access) + design-system §5.
- **Adding a collection** → architecture-spec §11 (index, rule, rules-test classification, backup lists).
- **Clicking through the whole app on realistic mock data** → `tour/README.md` (`npm run tour`).
- **Loading realistic demo data into dev / staging (one command)** → `seed/README.md` (`npm run seed`).
- **Releasing** → runbook §4.
- **How much the free (Spark) plan can carry, and nightly job budgets** → AUDIT-2026-12-08-SCALE §2, architecture-spec §10.
- **A user reports a problem** → runbook §5, then ISSUES.md.

## Keeping docs current

When a change alters behaviour described above, update the matching "Current" doc
in the same change, and add an entry to `ISSUES.md`. Don't edit historical docs
except to add a status note at the top.
