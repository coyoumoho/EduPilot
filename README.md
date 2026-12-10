# EduPilot — Smart School Management System

A complete, production-oriented school management platform for private schools (primary, middle and high school) connecting **Administration**, **Teachers** and **Parents** in one system.

> **Upgrade 0005** adds the **Platform Super Admin & subscription enforcement layer**: one seeded Super Admin account (`Touilebabdelmounim74@gmail.com`, temp password forced to change at first login) with a secure password page, a tenant console that lists every school with its license, usage and users and can **activate / deactivate / suspend** each school's access, and the 500 MAD setup + 600 MAD/year subscription model enforced **server-side on the sync API** — push/pull is refused with 403 `subscription_*` while a school is inactive/suspended, and suspended schools lose logins AND live sessions entirely. Verified by 47 new assertions (`scripts/test-superadmin.sh`) on top of the 61-check multitenant and 290-check e2e suites. See §8e.

> **Upgrade 0004** completes the **Secure Multi-Tenant SaaS transformation**: every school is an isolated workspace enforced in the backend AND the database (session-derived School ID — never trusted from the client), IDOR-safe `[id]` routes (foreign records 404), multiple administrators per school with School Owner / Administrator / Accountant / Receptionist profiles and a privilege-escalation firewall, per-school settings, tenant-preflight on offline replay (cross-school queued ops rejected with `school_mismatch`), and school-scoped audit. Verified by 58 isolation assertions (`scripts/test-multitenant.sh`) on top of the 287-check e2e suite. See §8d.
>
> **Upgrade 0003** adds the complete **School License & User Management System**: multi-school workspaces, direct teacher/parent registration from the admin panel, one-time activation links / invitation codes / QR activation cards, bulk Excel/CSV import, subscription plans with owner-editable limits, license enforcement with grace policy, a separate Platform Owner console, login rate limiting and audit trails — all offline-first. See §8c and `docs/API.md`.
>
> **Upgrade 0002** added: Smart Student QR Cards, Financial Intelligence, Progress Intelligence, a Timetable Generator, a Parent Communication Center, and the Central School Server sync layer (devices, incremental pull, server-side conflict registry). See §8b and `docs/API.md`.

| | |
|---|---|
| **Stack** | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 · SQLite (better-sqlite3) |
| **Languages** | Arabic (default, full RTL) · Français · English — switchable from the top bar |
| **Currency** | MAD by default (configurable in Settings) |
| **Portals** | `/owner/*` (Platform Owner) · `/admin/*` · `/teacher/*` · `/parent/*` with role-based navigation and permissions |
| **Offline** | PWA + offline outbox with idempotent synchronization (see *Offline & sync*) |

Demo accounts (after loading demo data): `admin` / `teacher` / `parent`, password `demo1234`.

---

## 1. Setup

Requirements: **Node.js 20+** (tested on Node 24) and npm.

```bash
cd edupilot
npm install
npm run dev          # http://localhost:3000
```

On first run the app opens the **setup wizard** (`/setup`): school identity → language & currency → academic year & terms → grade levels → classes → subjects → administrator account. At the end you may load a clearly-labelled **demo dataset** (57 students, 8 teachers, 44 parents, attendance, grades, invoices, payments, expenses, announcements — all flagged `is_demo = 1` so it can never mix with real records and can be wiped safely from **Settings → Demo mode → Reset**).

To start with demo data immediately (fresh database):

```bash
curl -X POST http://localhost:3000/api/setup/seed-demo
```

The SQLite database is created automatically at `data/edupilot.db` (WAL mode, foreign keys ON). Migrations in `src/db/migrations/` are applied on boot.

## 2. Build

```bash
npm run build         # production build (Turbopack)
npm start             # serve the production build on port 3000
npx tsc --noEmit      # type check
```

## 3. Testing

A full end-to-end suite (**290 checks**) is included:

```bash
# with the dev server running on :3000 and a FRESH database
bash tests-e2e.sh
```

Coverage: authentication (all roles, wrong-password rejection), RBAC (parents denied other-family data, teachers denied finance, teachers denied user management), student CRUD + CSV import/export + archive, timetable conflict detection + **generator (blockers, locked lessons, refused apply when blocked)**, invoice generation (idempotent), payment recording + allocation + over-payment rejection + replay idempotency, expenses, attendance bulk save/update, grade bulk save + weighted report (averages/rank), homework, observations, parent dashboard + child scoping, announcements with notification fan-out, search (incl. by receipt number), users/settings/audit/backup export, offline sync replay (apply / duplicate / unknown-route), all 10 report types + CSV, all portal pages render, print pages, ar/fr/en with RTL/LTR direction — plus the upgrade suites: **QR lifecycle (issue / scan preview / confirm / duplicate / unknown / revoke / rotate / teacher & parent denials), financial intelligence (actuals, aging, forecast labeled estimated, alerts, CSV, parent scope, teacher denied), progress intelligence (student detail, rules, acknowledge, scope denials), messaging (open/send/replay/read-receipts/attachments/search/offline replay/absence notification), central sync (devices, incremental pull scoped per role, conflicts registry)** — and the Super Admin suite `scripts/test-superadmin.sh` (47 checks: seeded-account login by email and username, forced password change, wrong-current-password rejection, guarded-API lockout until the change, portal isolation, subscription levers, login/sync enforcement per status, pricing snapshots, history + audit, data preservation, pristine reset).

Grade math verified against the database: subject average = Σ(score/max×20×coef)/Σcoef over non-missing grades; term average = Σ(subjectAvg × subject coefficient)/Σ(subject coefficients); class average and rank computed over classmates. Missing grades are excluded, never counted as zero.

## 4. Backup & recovery

* **Export**: `/admin/backup` → downloads `edupilot-backup.json` (all tables — including financial history, audit log, QR credentials, conversations and attachments; sessions are excluded; user password hashes are bcrypt hashes, never plaintext).
* **Restore**: upload the JSON in `/admin/backup` → replaces all data inside one transaction and signs everyone out.
* Recommended cadence: weekly export to external storage.
* Financial history is never hard-deleted by ordinary user actions: invoices are *voided*, students/teachers/parents are *archived*, expenses are corrected by new entries.

## 5. Offline & synchronization (Central School Server)

* The app is a **PWA** (`public/manifest.webmanifest`, service worker `public/sw.js` in production): the shell and the last-fetched GET data are cached, so authorised users can re-read students, timetables, grades, attendance, homework, announcements and previously synchronised financial records while offline.
* Every mutation goes through `apiFetch` (`src/lib/offline.ts`) which attaches a **client UUID** (idempotency key). When the network is down the mutation is queued in a local **outbox** instead of being lost; the UI shows a pending-sync pill and the offline banner, and toasts explicitly say the change is *saved locally and will sync when back online* — the system never claims offline changes have reached other users.
* When connectivity returns the outbox replays through `/api/sync/push`, which re-invokes the *same* API route handlers server-side (same auth, validation, audit). Replays are duplicate-proof (`sync_log.client_uuid` UNIQUE + unique `client_uuid` columns on payments/expenses/messages).
* **Incremental pull**: after replaying the outbox the client calls `/api/sync/pull?since=<cursor>` and downloads **only rows changed since the last pull**, scoped to what the caller is authorized to see (parents: own children only; teachers: assigned classes; administration: the full registry). Unchanged records are never re-transferred.
* **Devices**: each browser generates a random device UUID (once, in localStorage) and registers it with `/api/sync/devices` — the administration can see the device registry with last-seen times.
* **Conflict detection & resolution**: offline edits carry the row version they were based on; if the server row changed in the meantime the replay returns a conflict, a **server-side `sync_conflicts` record** is created (client payload + server version, status pending) and the user chooses *keep server version* or *resend mine* — the choice is recorded, closing the conflict. Sync status in the shell covers: synced / pending / in progress / failed / conflict requiring attention.
* Multi-device reality: this deployment's SQLite database *is* the central server store — all clients talk to it through the API on port 3000. A standalone SQLite file on one device is not presented as a shared database.

### 5b. Offline-first verification (actually tested with the network disabled)

Two verifications run against the exact production build (see `download/EduPilot-OFFLINE-TESTED.md`
for the full tested matrix and honest limitations):

* **Test A — no internet at all**: the standalone production server runs inside an isolated
  network namespace (loopback only, no default route — Wi-Fi/mobile data disabled) and the
  complete 214-check e2e suite passes against it. Login, CRUD, QR cards + scanning, attendance,
  finance & forecasting, progress insights, timetable generation, messaging, sync replay,
  reports, printing and the three languages all work purely from the local SQLite database.
* **Test B — browser offline mid-session (Playwright/Chromium)**: after login, the device's
  network is disabled; pages keep rendering from the service-worker shell, a parent message
  queues as *Pending (offline)* (never delivered/read), QR attendance is validated against the
  cached class roster and queued, the sync pill/sync center clearly show *pending / failed /
  conflict / synced* states, and on reconnection the outbox replays automatically — the
  message and attendance verifiably reach the server (checked through the API afterwards).
  A network-level failure never deletes or marks-fails queued data; only a server-side
  rejection does.

The central server is a synchronization and communication layer — never a runtime dependency
for basic local functionality.

## 6. Architecture

```
src/
  app/
    api/…            REST endpoints (JSON envelope {ok,data} / {ok,code})
    admin|teacher|parent/  portal pages (layouts carry auth guard + nav)
    print/…          printable documents (report card, receipt, invoice, statement, ID card, class list, timetable)
  components/        UI kit (DataTable, Modal, ConfirmDialog, StatCard, …) + portal shell
  lib/               db (SQLite + migrations), auth (bcrypt + sessions), permissions (RBAC matrix),
                     offline (outbox), settings, seed (demo data), i18n (ar/fr/en dictionaries)
  db/migrations/     SQL schema (30+ tables, FKs, indexes, unique constraints, updated_at triggers)
```

* **RBAC**: `super_admin` > `admin` > `teacher` / `parent` with a separate financial permission group (teachers hold no finance permissions; parents only see their own linked children). Scope helpers: `teacherClassIds`, `parentStudentIds`.
* **Security**: bcrypt password hashing, httpOnly session cookies, server-side scoping on every query, medical notes restricted, audit log of every mutation, no sensitive data in logs.
* **i18n**: all UI strings translated in the three dictionaries (`src/lib/i18n/`); dates, numbers and currency localised via `Intl` (`ar-MA` with Western digits); RTL applied at the `<html>` level with logical CSS properties everywhere.
* Detailed module contracts: see `ARCHITECTURE.md`.

## 7. Android (Capacitor) — optional packaging

The web app is a PWA and can be wrapped for Android when desired:

```bash
npm install @capacitor/core @capacitor/cli
npx cap init "EduPilot" com.school.edupilot --web-dir=public   # or point the server URL at your deployment
npx cap add android
# host the app (e.g. npm start behind HTTPS) and set server.url in capacitor.config.json to that origin,
# then: npx cap open android  → build APK from Android Studio
```

Because the app's data lives on the server (port 3000 origin), point Capacitor's `server.url` at your deployed instance so all devices share one database. An APK is only produced by an actual Android Studio build — this project does not claim to ship one.

## 7b. Windows single executable (Node SEA)

`npm run build && node scripts/build-exe.mjs` produces a **standalone Windows `EduPilot.exe`**
(single file, no installation, no external files) from the current build:

1. `scripts/build-exe.mjs` assembles a payload (Next standalone output + static assets +
   demo database seed, with non-target native binaries stripped),
2. embeds the payload as assets in a Node **SEA** blob (`node --experimental-sea-config`),
3. injects the blob into a copy of Windows `node.exe` with `postject`, alongside a
   self-extracting launcher (`scripts/launcher.js`) as the embedded main script.

First launch: the exe extracts itself to `%LOCALAPPDATA%\EduPilot` (app files + SQLite
database seed), then serves the app on `http://127.0.0.1:3000` and opens the browser.
Subsequent launches start in seconds and reuse the same data directory (data survives
app updates). A lock file prevents double instances. The same recipe also builds a Linux
verification binary (`EduPilot-linux-test`) used to smoke-test the exact shipped blob.

## 8. Daily use map

* **Administration**: dashboard (KPIs + charts), students (CRUD, CSV import/export, ID cards, profiles), **QR cards (issue/rotate/revoke, print single + class batches)**, parents & links, teachers & subject assignments, classes/subjects/academic years/terms, timetable with conflict detection + **generator (constraints, blockers, locked lessons)**, attendance overview, finance (fees, monthly invoice generation, payments with allocation, expenses), **financial intelligence (aging, behavior, estimated forecast, alerts, reminders)**, announcements with targeted notification fan-out, **progress intelligence feed**, **messaging center**, reports (10 types, CSV), users, settings, audit log, backup/restore, **QR attendance scanner**.
* **Teachers**: today's classes, attendance taking (4 states + reasons, offline-capable), **QR attendance scanning (camera + offline roster cache)**, grade entry with weighted averages, homework with calendar, student observations, **progress feed for their classes**, personal timetable, **messaging with parents**.
* **Parents**: child switcher, today's schedule, attendance summary, grades and report cards, **progress dashboard (subject trends, attendance, homework, insights)**, homework, timetable, financial statements (invoices/payments/outstanding), announcements, **two-way messaging with the school**.

## 8b. The five upgraded modules (0002)

1. **Smart student QR cards** — every student gets an opaque random credential (`EP1-XXXXXXXX-XXXX`). The QR payload contains **only** that token — no name, number, class or any personal data; the token is validated against the local authorized database (`student_qr_codes.token_hash`, SHA-256). Scanning shows the student's identity for confirmation **before** attendance is written; duplicates per (student, date, session) are impossible; credentials can be revoked and rotated (old one dies instantly). Cards print with school header, photo, name, class and academic year — single or whole-class batches — and the print dialog produces PDF. The scanner works offline: the class roster (hashes only) is cached in the browser and confirmed attendance queues in the outbox.
2. **Financial intelligence** — actual revenue, outstanding and overdue with an **aging analysis** (current / 1–30 / 31–60 / 61–90 / 90+), per-student payment histories, on-time behavior, monthly and yearly summaries, cash-flow charts, alerts (overdue invoices, unusual month-over-month changes) and payment reminders to parents. The 6-month **forecast is explicitly labeled ESTIMATED**, with its assumptions (weighted moving average + aging-weighted collection share) and a confidence indicator based on real data coverage. Filters by year/class/student; CSV (Excel) export; print report. Predicted payments are never shown as confirmed income.
3. **Progress intelligence** — per-student dashboard (subject averages current vs previous term, grade timeline, attendance statistics, homework completion) plus a cross-student insight feed with **transparent rules**: average drop ≥ 2 pts → alert, improvement ≥ 2 pts → noted, below pass mark, attendance decline (< 80% and −15 pts vs last month), ≥ 3 incomplete past-due assignments. Every insight shows the numbers it was derived from; nothing is invented. Insights can be acknowledged; progress reports print per student.
4. **Smart timetable generator** — administration configures school hours, period length, breaks, weekly subject hours per class, max teacher/class daily load and teacher unavailability. The engine (local, deterministic — no external AI) generates a preview, **explains blockers when constraints are impossible** (not enough periods, teacher overloaded, no valid slot), refuses to apply blocked generations, respects **locked lessons** (which stay in place across generation and manual edits), and the manual grid retains teacher/class/room conflict detection with a full revalidation report.
5. **Parent communication center** — one conversation thread per (student, parent) linking the teachers of the child's class and the administration. Read receipts and delivery flags come **only from the server** (set when the recipient actually fetches the thread); an offline message stays visibly *pending* until the server confirms. Attachments ≤ 1.5 MB travel with the message; search by conversation and within a thread. Absences, late arrivals and payment reminders generate local notifications. Role-based access is enforced server-side: parents only their own children's threads, teachers only classes they teach.

## 8c. School License & User Management (0003)

1. **Multi-school architecture** — every school has its own workspace: `schools`, `school_licenses`, `subscription_plans` (STARTER/STANDARD/PROFESSIONAL + custom), `subscription_history`. Users, teachers, parents and students are scoped by `school_id`; school administrators only ever see their own school's accounts (cross-school requests return 403 `cross_school_access`). The Platform Owner (super_admin, `/owner` console) can create schools with their first administrator, switch plans, extend/renew/suspend licenses, tune every plan limit and review subscription history — without touching code.
2. **Direct teacher registration (Phase 2)** — from `/admin/users` → *Add teacher*: full profile (name AR/EN, gender, phone, email, address, specialization, hire date, salary) + subjects + classes + account username (auto-generated from the name when blank) + activation method — in **one** request (`POST /api/accounts/teacher`). No invitation round-trip. The response shows the temporary password exactly once (bcrypt-hashed in the DB; must be changed at first login).
3. **Direct parent/guardian registration (Phase 3)** — same flow (`POST /api/accounts/parent`) with relationship (father/mother/guardian), custody notes and **student links chosen from the school roster**; one guardian can be linked to several children and several guardians to one student (`/api/accounts/relations` with full server-side validation and `relationship_history`).
4. **Activation methods (Phase 4)** — admin picks per account: temporary password, one-time setup link (`/activate?token=…`), human-usable invitation code (`EDU-XXXX-XXXX`), or a printable **QR activation card** (`/print/activation/[id]` — the QR contains only the activation URL, never passwords or student data). Tokens are 256-bit random, expire after 7 days, are single-use and revocable; statuses: pending/activated/expired/revoked.
5. **Bulk Excel/CSV import (Phase 5)** — download the ready-to-use `.xlsx` template (teachers or parents), upload, review the preview (row-level validation: required fields, phone/email formats, relationship, student numbers, duplicates, license capacity), then confirm. The final report counts imported/duplicates/invalid/failed, shows the generated passwords once, and a downloadable error CSV. Re-importing the same file imports nothing (file-hash + duplicate detection).
6. **Licenses & enforcement (Phases 6–7)** — plans with owner-editable limits (admins/teachers/parents/students/devices). Creation of new teacher/parent/student/admin records is blocked while the license is expired/suspended or the limit is reached — with the current usage in the error payload; **existing accounts are never auto-deactivated and no historical data is deleted**; expiry beyond `grace_days` degrades to a restricted state.
7. **Dashboards (Phases 8–9)** — separate `/owner` console (schools, license states, totals across schools, plans editor, subscription history, audit) and the school admin user-management page (people counters, license usage bars with last-validation watermark, direct actions, import, CSV export).
8. **Roles** — Platform Owner (`super_admin`), School Administrator (`admin`), Teacher, Parent + the sub-role profiles **Accountant** and **Receptionist** (modelled as `users.perm_profile` so the DB role CHECK stays stable — server-enforced in `can()`, never trusted from the client). Account lifecycle: `active` / `suspended` (login blocked with a clear reason) / `inactive` / `pending` (awaiting activation).
9. **Security (Phase 12)** — bcrypt hashing, server-side RBAC on every route, login rate limiting (5 failures / 10 min per username, success clears the counter), `created_by` attribution on every account, full audit log, parent-child relationship validation on the server, cross-school isolation.
10. **Offline-first (Phase 11)** — direct account creation and relationship changes queue in the outbox when offline and replay through `/api/sync/push` (license re-checked at replay time; duplicates are prevented by `client_uuid` idempotency). The license panel caches the last validated snapshot in localStorage and shows the last validation time while offline. A pending offline account is never claimed to exist anywhere else before the sync confirms.


## 8d. Secure Multi-Tenant SaaS (0004)

1. **Tenant isolation in the backend AND the database** — the acting school is derived from the signed-in session (`schoolIdOf(user)`), never from a client-supplied School ID. Every list, search, dashboard, report, CSV export and sync-pull gains `AND school_id = ?`; `[id]` routes verify the row's school and return **404 for foreign records** (existence is never confirmed). 23 tables gained `school_id` (additive migration `0004_multitenant.sql`, all rows backfilled, none deleted), plus tenant indexes; `settings` became per-school with `UNIQUE(school_id, key)`.
2. **Multiple administrators per school** — `owner` (School Owner) profile joins `accountant` / `receptionist`, enforced server-side in `can()`. The School Owner creates/manages administrators and their permissions; a privilege-escalation firewall (`canManageAdmins`) prevents ordinary admins from minting peers or super admins, or touching another administrator's account. The first admin of a newly created school is a School Owner.
3. **Offline replay preflight** — queued operations replay through `/api/sync/push` only inside the replaying user's school; cross-school ops are rejected with `school_mismatch` and logged; suspended users' queued ops are refused on reconnection. Duplicate replay stays a no-op (`client_uuid` idempotency), stale-version edits stay 409 conflicts.
4. **Platform privacy rule** — the Platform Owner has no default access to any school's private records on domain routes; owner-console endpoints (schools/plans/licenses) are separate and permission-gated.
5. **Verification** — `scripts/test-multitenant.sh`: 58 assertions covering school isolation, multi-admin, IDOR (read/write/delete via URL and FK tampering), privilege escalation, offline cross-school replay, concurrent editing, permission revocation, per-school subscription limits, parent/teacher isolation and migration preservation; plus the full e2e regression (287 checks) and `tsc --noEmit`.

## 8e. Platform Super Admin & Subscription Enforcement (0005)

1. **The Super Admin account** — migration `0005_superadmin.sql` seeds exactly one platform Super Admin (`Touilebabdelmounim74@gmail.com`, username `touilebabdelmounim74`, temporary password `12345` bcrypt-hashed with `must_change_password = 1`). Any account that previously held the platform role is demoted in place to a school **owner** profile — every school-admin capability is preserved, only the platform console moves. First login redirects to `/change-password`; until the change, every guarded API returns 403 `password_change_required`. The Super Admin signs in with the email address or the username.
2. **Secure password change** — `/owner/security` (Super Admin only, same `platform.manage` gate as the whole console): verifies the current password server-side via `POST /api/profile`, enforces the ≥ 6-char policy, records the change in the audit log and lists the account's active sessions.
3. **Tenant console** — `/owner/dashboard` shows every registered school with its subscription status, license state and expiry, plan, fee snapshot and usage; `/owner/schools/[id]` adds the user roster, subscription history and license levers. Three levers per school via `PATCH /api/schools/[id]`: **activate** (`active`), **deactivate** (`inactive`), **suspend** (`suspended`) — each recorded in `subscription_history` and the audit log.
4. **Subscription model** — 500 MAD one-time setup + 600 MAD annual per school: `subscription_plans.setup_fee/annual_fee` (editable per plan), snapshotted onto `school_licenses` so renewals keep the price of record; shown on the console, in `GET /api/schools` and inside subscription history notes.
5. **Enforcement semantics** — `subscription_status` rides on top of the existing license lifecycle (nothing about licenses changed):
   * *active* — everything works as before;
   * *inactive* — sync push AND pull are refused server-side (403 `subscription_inactive`); logins keep working and stored data stays readable (read-only degradation, historical data never deleted);
   * *suspended* — sync refused (403 `subscription_suspended`), logins refused (`school_suspended`) and existing sessions stop resolving — the school is fully dark until reactivation;
   * expired/grace licenses keep the Phase 7 policy (grace = pull allowed, push refused; expired = both refused);
   * the Super Admin account itself is exempt from every block so the console is always reachable to reactivate a school.
6. **Nothing else moved** — offline queueing, conflict detection, tenant isolation, teacher/parent tables and the sync protocol itself are untouched; the gate is a pre-check at the top of `/api/sync/push` and `/api/sync/pull`. Offline clients keep their outbox/local cache and resume cleanly after reactivation (queued ops replay at that point).

## 9. Implemented features & remaining limitations

**Implemented in this upgrade** — QR identification (issue/rotate/revoke/scan/offline scan/batch cards), financial intelligence (actuals/aging/behavior/forecast/alerts/reminders/exports), progress intelligence (feed + detail + printable reports + acknowledgment), timetable generator (constraints/blockers/locks/apply/revalidate), messaging (threads, receipts, attachments, search, offline queue), central server sync (idempotent push, incremental pull, devices, server-side conflict registry), versioned migration 0002 preserving all existing data, trilingual UI for every new feature with full RTL — by upgrade 0003: license & user management (multi-school, direct registration, activation methods, bulk import, license enforcement, owner console, rate limiting, audit), versioned migration 0003 preserving all data — by upgrade 0004: the secure multi-tenant transformation (tenant isolation in backend + DB on all 23 domain tables, IDOR-safe routes, multi-admin RBAC with School Owner profile and escalation firewall, per-school settings, tenant-preflight on offline replay), versioned migration 0004 preserving all data, 58-assertion isolation suite on top of the 287-check e2e suite — and by upgrade 0005: the platform Super Admin layer (seeded single account with forced first-login change, secure password page, tenant console with activate/deactivate/suspend levers, 500 MAD setup + 600 MAD/year pricing snapshots, server-side sync enforcement with 403 subscription_* rejections, suspended-school login + session blocks), versioned migration 0005 preserving all data (additive columns + one seeded account), 47-assertion Super Admin suite on top of the 61-check multitenant and 290-check e2e suites.

**Honest limitations**:

* *Camera scanning* needs a browser with `getUserMedia` (works on `localhost` and HTTPS deployments; the Windows exe serves on `127.0.0.1` which browsers treat as secure). Manual token entry always works.
* *PDF export* is produced through the browser print dialog (print-optimized pages; "Save as PDF"), and *Excel export* is BOM-prefixed CSV (opens directly in Excel) — no binary .xlsx/.pdf writer is bundled.
* *Timetable generation* is a deterministic greedy + repair solver: it explains and refuses impossible constraint sets, but does not guarantee a globally optimal timetable; extreme configurations may need manual tuning after generation.
* *Forecast* is an extrapolation of recorded payments — its confidence is stated, and it is never presented as confirmed income.
* *Attachments* are stored inline in SQLite (≤ 1.5 MB) to keep the offline-first architecture; larger files need a future file store.
* *Sync conflicts* on the same record are detected on replay (version guard); simultaneous edits on *different* fields of the same row are still last-write-wins-with-warning, not field-level merge.
* *Accountant / Receptionist* are permission profiles of the admin role (the SQLite role CHECK cannot be altered in place; profiles are enforced server-side in `can()` and shown in the UI).
* *Bulk import* requires connectivity for the upload itself (multipart); the preview/confirm state is stored server-side per job so an interrupted import is safely one-shot.
* *Excel template* generation and parsing use the bundled SheetJS (`xlsx`) library; `.csv` output remains BOM-prefixed UTF-8.
* The Windows exe is built on Linux (Node SEA injection into the official `node.exe`) and smoke-tested via the Linux binary carrying the identical blob; final validation on a real Windows machine is recommended before distribution.
