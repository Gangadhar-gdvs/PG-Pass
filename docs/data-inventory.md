# PG-Pass — Personal Data Inventory

*Maintained under India's Digital Personal Data Protection (DPDP) Act, 2023.*

| Data Field | Collection / Storage | Purpose | Viewer Roles | Retention Policy |
| :--- | :--- | :--- | :--- | :--- |
| **Tenant Name** | Firestore (`tenants`) | Resident identification & receipt generation | Owner, Warden, Admin, Tenant | Kept for the stay; a deleted record is purged 365 days after deletion (`RETENTION_TENANT_DAYS`, nightly cleanup) |
| **Tenant Phone** | Firestore (`tenants`) | Communication, WhatsApp reminders | Owner, Warden, Admin | Kept until checkout + 365 days; never logged in server logs |
| **Tenant Email** (optional) | Firestore (`tenants`) | Rent reminders / receipts to residents without the app | Owner, Warden, Admin | Same as the tenant record |
| **Linked Resident Account** | Firestore (`tenants.residentUid`) | Shows this stay in that resident's app. Set only when the owner confirms the resident's join request or the resident proves the stay's pass + PIN — **never matched by phone** | System; the linked resident sees their own stay only | Same as the tenant record |
| **Phone Last 4 Digits** | Firestore (`tenants`) | Portal authentication PIN verification | System (constant time comparison) | Kept with tenant profile |
| **ID Proof Type** | Firestore (`tenants`) | Record that offline ID was sighted | Owner, Warden, Admin | No ID scans or Aadhaar/PAN numbers ever stored |
| **Move-in/out Photos & payment screenshots** | Backblaze B2 (private) + metadata in `movein_photos` | Room dispute evidence, deposit deductions, payment proof | Owner, permitted Warden, Admin with `pg.manage` (5-min presigned URLs) | Kept with the resident record and deleted with it: the nightly cleanup removes them (file first, then record) when the record is permanently purged 365 days after deletion, or on a verified erasure request (runbook §2). Decision 5 Dec 2026. An owner "removing" a photo is a soft delete (`deletedAt`; hidden, record + file kept until that purge) — 8 Dec 2026 |
| **Deposit Records** | Firestore (`deposits`) | Refundable deposit accounting | Owner, Warden, Admin, Tenant | Retained with financial records |
| **Rent Records** | Firestore (`rent_records`) | Rent billing, UTR claims & receipts | Owner, Warden, Admin, Tenant | Retained for tax records |
| **Owner Name & Phone** | Firestore (`owners`) | Account identity & support | Owner, Admin | Active account lifetime |
| **Owner UPI ID & QR** | Firestore (`owners`) | Direct 0% rent collection | Owner, Residents, Admin | Active account lifetime |
| **Owner Profile Photo** (optional) | Backblaze B2 (`avatar/`, private) + key in `owners.avatarKey` | Shown on the owner's own account | Owner only (short-lived presigned URL) | Until the owner removes/replaces it (old file deleted on replace) or the account is closed |
| **Resident Account** (name, phone, email) | Firebase Auth + Firestore (`residents`) | Resident sign-in and profile. The phone is contact data only; it gives no access to any stay | The resident; Admin (platform search) | Account lifetime. "Delete my account" disables it at once (soft; restorable 30 days, `restoreUntil`); erasure on request per runbook §2 |
| **House-rules acceptance** (version, time, channel) | Firestore (`tenants.rulesAcceptance`, `rulesAcceptanceHistory`; `join_requests.rulesAcceptedVersion`) | Proof the resident agreed to the PG's rules | Owner, permitted Warden, the resident, Admin | Same as the tenant record |
| **Owner closure request** (reason text) | Firestore (`owners.closureRequest`, `closureHistory`) | Close a PG account with the admin's help | Owner, Admin | Account lifetime |
| **Join Requests & Chat** | Firestore (`join_requests`, `join_requests/*/messages`) | Resident ⇄ owner conversation before a room is confirmed (name, phone as typed, message, preferences, chat text) | The requesting resident; that PG's owner and staff with `manage_tenants` | Kept with the PG's records (closed requests stay for history) |
| **In-app Notifications** | Firestore (`notifications`) | Alerts with a deep link (rent confirmed, request updates, notices) | The recipient only | Kept with the account |
| **Push Tokens** | Firestore (`push_tokens`) | Deliver optional push notifications to a device | System only (no client access; not backed up) | Removed when push is turned off or FCM reports the token dead |
| **Staff/Warden Details**| Firestore (`staff`) | Scoped property management delegation | Owner, Warden, Admin | Active until owner revokes access |
| **Hashed IP address** | Firestore (`rate_limits`, short-lived) | Rate limiting / abuse prevention (SHA-256, truncated — not reversible to the IP) | System only | Deleted when the rate-limit window expires (nightly cleanup) |
| **Error & event logs** | Firestore (`system_logs`) | Diagnostics, security events (PII-redacted) | Admin with `logs.view` | Deleted after 90 days |
| **Owner Gmail connection** (optional) | Firestore (`owners.gmail`, encrypted refresh token) | Send reminders from the owner's own Gmail | System only | Until the owner disconnects Gmail |
| **Database Backups** | Backblaze B2 (`backups/`) | Disaster recovery | System / Admin only | AES-256-GCM encrypted, auto-purged after 30 days |

**Rent after a stay ends:** bills of a moved-out or deleted stay are marked
`cancelled` (kept for history, excluded from dues and reminders), never deleted.

**Data download (DPDP portability):** a resident can download their own data
from Home → "Download my data" (`GET /api/resident/export`). Erasure requests:
`docs/runbook.md` §2.
