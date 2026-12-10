# EduPilot — API Reference

All endpoints are server-side rendered Next.js route handlers under `/api/*`.
Every response uses the envelope:

```json
{ "ok": true,  "data": { … } }
{ "ok": false, "code": "machine_code", "message": "human text" }
```

Authentication: `edupilot_session` httpOnly cookie (30 days). Roles: `super_admin` > `admin` > `teacher` / `parent`.
Permissions are checked **server-side on every request** via the RBAC matrix (`src/lib/permissions.ts`); scoping helpers restrict teachers to their assigned classes and parents to their linked children. Mutations accept an optional `clientUuid` (idempotency key used by the offline outbox replay) and `baseUpdatedAt` (version guard for conflict detection). Audit-sensitive mutations write to `audit_logs`.

## Contents

1. [Setup & auth](#1-setup--auth)
2. [People](#2-people) — students / parents / teachers / users / profile
3. [Academics](#3-academics) — years / classes / subjects / options
4. [Timetable](#4-timetable) — sessions · **generator · constraints · conflicts**
5. [Attendance](#5-attendance) — bulk save · **QR scan**
6. [Grades / homework / observations](#6-grades--homework--observations)
7. [Finance](#7-finance) — fees · invoices · payments · expenses · **intelligence**
8. [Communication](#8-communication) — announcements · notifications · **messaging center**
9. [Intelligence](#9-intelligence) — **progress**
10. [QR credentials](#10-qr-credentials)
11. [Sync (Central School Server)](#11-sync-central-school-server)
12. [System](#12-system) — dashboard · search · reports · backup · audit

---

## 1. Setup & auth

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | public | `{username,password}` → sets session cookie, returns role redirect |
| POST | `/api/auth/logout` | any | destroys session |
| GET | `/api/auth/me` | any | current user |
| GET | `/api/setup/status` · POST `/api/setup/complete` | public→admin | first-run wizard |
| POST | `/api/setup/seed-demo` | super_admin or empty DB | loads the demo dataset (`is_demo=1` rows only) |
| POST | `/api/setup/reset-demo` | super_admin | deletes exactly the `is_demo=1` rows |
| GET/POST | `/api/profile` · PATCH / POST(pwd) | any authenticated | self-service profile edit + password change (own row only) |

## 2. People

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/students?q=&class_id=&page=&page_size=&format=csv` | students.read | search + CSV |
| POST | `/api/students` | students.write | create (idempotent on clientUuid) |
| PATCH/DELETE | `/api/students/{id}` | students.write | update (version-guarded) / archive |
| POST | `/api/students/import` | students.write | CSV import |
| GET/POST/PATCH/DELETE | `/api/parents`, `/api/parents/{id}` | parents.read/write | |
| GET/POST/PATCH/DELETE | `/api/teachers`, `/api/teachers/{id}` | teachers.read/write | |
| GET/POST/PUT/DELETE | `/api/users`, `/api/users/{id}` | users.manage | administration only |

## 3. Academics

| Method | Endpoint | Access |
|---|---|---|
| GET/POST | `/api/academic-years` | academics.manage |
| GET/POST/PATCH/DELETE | `/api/classes`, `/api/classes/{id}` | academics.manage |
| GET/POST/PATCH/DELETE | `/api/subjects`, `/api/subjects/{id}` | academics.manage |
| GET | `/api/academics/options` | any (scope-filtered classes/teachers/terms) |

## 4. Timetable

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/timetable?class_id=\|teacher_id=\|child_id=` | any (scoped) | sessions incl. `locked` |
| POST | `/api/timetable` | timetable.manage | create session (conflict-checked: teacher/class/room) |
| PATCH | `/api/timetable/{id}` | timetable.manage | edit; `{locked:bool}` toggles the lesson lock (locked lessons refuse edits/deletes) |
| DELETE | `/api/timetable/{id}` | timetable.manage | delete (refused while locked) |
| GET | `/api/timetable/conflicts` | timetable.manage | full revalidation report |
| **GET** | **`/api/timetable/constraints?year_id=`** | timetable.manage | generator config + classes/subjects/teachers/assignments |
| **POST** | **`/api/timetable/constraints`** | timetable.manage | save `{config}` (hours, breaks, limits, teacherBusy, subjectHours) |
| **POST** | **`/api/timetable/generate`** | timetable.manage | `{class_ids, config?, apply?}` — preview returns sessions + **blockers** + stats; `apply:true` replaces non-locked lessons, refused (`generation_blocked`) when unplaced lessons exist |

## 5. Attendance

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/attendance?class_id=&date=&session_id=` | attendance.read | roster + existing records + 14-day history |
| GET | `/api/attendance?class_id=&month=&summary=month` | attendance.read | per-day counts |
| GET | `/api/attendance?student_id=` | attendance.read | one student's history (scoped) |
| POST | `/api/attendance` | attendance.write | bulk upsert; one record per (student, date, session); **creates parent notifications for newly recorded absences/late** |
| **POST** | **`/api/attendance/scan`** | attendance.write (teacher: own classes) | QR attendance: `{token,date?,session_id?,confirm?,clientUuid}` → preview identity (`matched`) or write (`confirmed`); same-student/day/session returns `duplicate`; unknown → `qr_unknown`; revoked → `qr_revoked` |

## 6. Grades / homework / observations

| Method | Endpoint | Access |
|---|---|---|
| POST | `/api/grades` (bulk, idempotent) · GET `/api/grades/report?student_id=&term_id=` | grades.write / read |
| GET/POST/PATCH/DELETE | `/api/assignments`, `/api/assignments/{id}` | homework.write |
| POST | `/api/observations` | observations.write |

## 7. Finance

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET/POST/PATCH | `/api/fee-structures` | fees.manage | |
| GET/POST | `/api/invoices` · GET/PATCH `/api/invoices/{id}` | invoices.manage | `action:"generate",month` billing run (idempotent) |
| GET/POST | `/api/payments` · GET/PATCH `/api/payments/{id}` | payments.manage | allocation + over-payment rejection; CSV |
| GET/POST/PATCH/DELETE | `/api/expenses` | expenses.manage | |
| GET | `/api/finance/summary` | finance.reports | period aggregates (pre-existing) |
| **GET** | **`/api/finance/analysis?year_id=&class_id=&student_id=&format=csv`** | finance.reports / parent-scope | full intelligence: totals, aging buckets, monthly actuals, payment behavior, top outstanding, **forecast (estimated:true + assumptions + confidence)**, active alerts; CSV section export |
| **POST** | **`/api/finance/analysis`** | payments.manage | `{action:"remind"}` → payment-reminder notifications to parents with open balances; `{action:"dismiss",alert_id}` |

For the parent role the same GET returns **only their own children**: per-child invoiced/paid/outstanding/last payment + recent payment history — **no forecast, no school-wide numbers**.

## 8. Communication

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET/POST/PATCH/DELETE | `/api/announcements`, `/api/announcements/{id}` | announcements.write | targeted notification fan-out |
| GET/POST | `/api/notifications` | notifications.read | bell list; `action:"read"\|"mark_all_read"` |
| **GET** | **`/api/messages/conversations?q=&student_id=`** | staff (scope) / parent (own) | thread list in caller's scope |
| **POST** | **`/api/messages/conversations`** | staff only | open `{student_id,parent_id,title}` — teacher must teach the student's class; parent link validated |
| **GET** | **`/api/messages?conversation_id=&q=`** | participants only | messages (oldest first) with attachment metadata; **fetching as the recipient marks the other side delivered+read (server-confirmed receipts)** |
| **POST** | **`/api/messages`** | participants | `{conversation_id, body, attachment?{name,mime,size,data}}` — idempotent on clientUuid; attachment ≤ 1.5 MB |
| **GET** | **`/api/messages/attachments/{id}`** | participants only | download |

## 9. Intelligence

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/progress/student?student_id=` | admin any · teacher own classes · parent own children | full progress: subject averages (current vs previous term), grade timeline, attendance stats, homework, rule-based insights with evidence |
| GET | `/api/progress/insights?class_id=&severity=&kind=` | staff / parent (own) | refresh + list active insights; response includes the **transparent rule descriptions** |
| POST | `/api/progress/insights` | staff | `{action:"acknowledge",id}` |

## 10. QR credentials

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/qr?class_id=` | admin · teacher (own classes) | students + credential state; **raw token never returned** (4-char preview only) |
| POST | `/api/qr` | students.write (administration) | `{action:"issue"\|"rotate"\|"revoke", student_id}` — issue/rotate returns the **raw token exactly once** |
| GET | `/api/qr/manifest?class_id=` | teacher (own classes) · admin | offline roster: student id/name/class + **token hashes only** (not reversible into tokens) |

## 11. Sync (Central School Server)

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| POST | `/api/sync/push` | any | replays one queued mutation `{uuid,method,url,body}` through the same route handler — idempotent (`sync_log`), conflict-aware; conflicts are persisted to `sync_conflicts` |
| **GET** | **`/api/sync/pull?since=ISO`** | any (role-scoped) | **incremental** delta download with cursor: only rows changed since `since`, scoped per role (parent: own children; teacher: assigned classes; admin: registry). Never re-transfers unchanged records |
| **POST** | **`/api/sync/devices`** | any | register/heartbeat device `{device_id,name?,platform?}` |
| **GET** | **`/api/sync/devices`** | audit.view | device registry (user, last seen) |
| **GET** | **`/api/sync/conflicts`** | own (admin: all) | conflicts requiring attention: client payload + server version + status |
| **POST** | **`/api/sync/conflicts`** | any (own records) | record resolution `{entity,client_uuid,mode:"keep_server"\|"keep_client"}` |

## 12. System

| Method | Endpoint | Access |
|---|---|---|
| GET | `/api/dashboard/admin` \| `/teacher` \| `/parent?child=` | role portals |
| GET | `/api/search?q=` | search.use |
| GET | `/api/reports?type=…&format=csv` | reports.view |
| GET/POST | `/api/backup` (export / restore) | backup.manage (super_admin) |
| GET | `/api/audit` | audit.view |

Offline behavior of every mutation: when the network is down, the client queues it in the localStorage outbox with its `clientUuid`; on reconnect `/api/sync/push` replays it through the exact same handler with identical auth/validation/audit — duplicate replays return `"duplicate"`, version conflicts return `"conflict"`. No offline change is ever claimed to have reached the server or another device before that confirmation.

## 13. School License & User Management (upgrade 0003)

### Direct account registration (school administrator creates accounts — no self-registration needed)

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| POST | `/api/accounts/teacher` | users.manage + teachers.write | full teacher profile + subjects + classes + login account in one transaction; `activation`: `temp_password` \| `setup_link` \| `invitation_code` \| `qr_card`; username auto-generated from the name when blank; license limit checked first; returns `{teacher_id, user_id, username, activation{tempPassword? \| token/url/code, expiresAt}}` — temp password shown exactly once |
| POST | `/api/accounts/parent` | users.manage + parents.write | guardian profile + login account + validated student links (`student_ids[]`, same school only) + custody note; returns children list; same activation methods |
| POST | `/api/accounts/relations` | parents.write | link/unlink guardians `{parent_id, student_ids[], unlink_student_ids[], primary_student_id?, custody_note}` — every change recorded in `relationship_history` |
| GET | `/api/accounts/relations?parent_id=` | parents.read | children linked to a guardian + relationship history |

**First-login forced password change (server-enforced):** accounts handed a temporary password (direct creation with `temp_password`, or an admin reset) carry `must_change_password = 1`. Until the user sets their own password via `POST /api/profile` (current+new), every `guard()`-protected API answers `403 {code: "password_change_required"}` and all portal layouts redirect to `/change-password`. The login response includes `must_change_password` and redirects there. Activation through a setup link / invitation code / QR card clears the flag (the user chose their own password there).

### Activation & invitations

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| POST | `/api/auth/activate` | public | `{token (raw token or EDU-XXXX-XXXX code), password}` → sets password, activates pending account; tokens are single-use, expire after 7 days, never contain passwords or student data |
| GET | `/api/invitations?status=` | users.manage | invitation list with statuses pending/activated/expired/revoked |
| POST | `/api/invitations` | users.manage | issue a fresh invitation for a user `{user_id, kind, days?}` — revokes previous pending tokens for that user |
| PATCH | `/api/invitations/[id]` | users.manage | revoke |
| GET | `/print/activation/[userId]` | admin | printable QR activation card (QR = activation URL only) |
| GET | `/activate?token=…` | public | password setup page |

### User lifecycle

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/users?role=&status=&school_id=&format=csv` | users.manage | school-scoped account list with status (`active\|pending\|suspended\|inactive`), perm_profile, children count, last login; CSV export |
| POST | `/api/users` | users.manage | create account (perm_profile `accountant\|receptionist` optional) |
| PATCH | `/api/users/[id]` | users.manage | `active`, `status` (suspend/activate), profile fields, `action: reset_password` \| `setup_link` \| `invitation_code` \| `qr_card` (returns one-time token/URL/code) |

### License & plans

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/license` | any (own school) | license + computed state (`trial\|active\|grace\|expired\|suspended`) + usage counters + `last_validated_at` |
| GET/POST | `/api/schools` | platform.manage | list schools with subscription status, license state/usage/user counts, fee snapshots (500 MAD setup + 600 MAD/year defaults) + platform totals; create school + license + optional first administrator |
| GET/PATCH | `/api/schools/[id]` | platform.manage | school info; **subscription levers (0005): `subscription_status: "active"\|"inactive"\|"suspended"`**; license management: `{license:{action:"assign_plan"\|"activate"\|"renew"\|"extend"\|"grace"\|"suspend", plan_id?, expires_at?, grace_days?}}` — every change recorded in `subscription_history` |
| GET/POST | `/api/plans` | licenses.manage (GET: any admin) | list plans (with `setup_fee`/`annual_fee`); create custom plan |
| PATCH | `/api/plans/[id]` | licenses.manage | edit every limit without code changes (max_admins/teachers/parents/students/devices, name, active, setup_fee, annual_fee) |

### Bulk import

| Method | Endpoint | Access | Notes |
|---|---|---|---|
| GET | `/api/import?template=teachers\|parents` | users.manage | ready-to-use `.xlsx` template download |
| GET | `/api/import` | users.manage | import job history |
| POST | `/api/import` (multipart `kind`, `file`) | users.manage | parse → validate (required fields, phone/email, relationship, student numbers, duplicates, license capacity) → preview job; same-file re-import flagged |
| POST | `/api/import/[id]/confirm` | users.manage | apply valid rows (per-row savepoints), final report with credentials shown once |
| GET | `/api/import/[id]/errors` | users.manage | CSV error report by row |

### Enforcement & security notes

* Creation of teacher/parent/student/admin records returns **403 `license_limit`** (with `{kind, used, max}`) or **403 `license_inactive`** (expired/grace/suspended) before anything is written.
* **Subscription enforcement (0005)** — `/api/sync/pull` and `/api/sync/push` are refused server-side, before any data moves, while a school's subscription is not active: **403 `subscription_inactive`** (deactivated — read-only degradation), **403 `subscription_suspended`** (suspended), **403 `subscription_expired`** / **403 `subscription_grace`** (license past expiry; grace keeps pull, refuses push). A suspended school also refuses logins (`school_suspended`) and its live sessions stop resolving; the platform Super Admin account is exempt from every block.
* The platform Super Admin is the single seeded account (`Touilebabdelmounim74@gmail.com`); its temporary password is changed through `POST /api/profile` (current password always verified server-side) or `/owner/security` inside the console.
* Login is rate-limited: 5 failures per username per 10 minutes → `429 too_many_attempts`; a successful login clears the counter. Suspended accounts get `account_suspended`, pending ones `account_pending_activation`/`invalid_credentials`.
* All new mutating endpoints accept `clientUuid` for offline replay idempotency and are registered in the sync route registry — offline account creations replay through `/api/sync/push` with the license re-checked at replay time.
* `school_id` scoping is server-side; cross-school access attempts return 403 `cross_school_access` and are audited.
