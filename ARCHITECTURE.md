# EduPilot — Architecture & Conventions (MANDATORY for all contributors)

Read this file completely before writing any code. The foundation is already built; every new module must follow these conventions exactly so the app stays coherent, buildable and offline-capable.

## Stack

- **Next.js 16.5 (App Router) + React 19 + TypeScript + Tailwind CSS v4** (CSS-first: tokens live in `src/app/globals.css` under `@theme`; utilities like `bg-navy-900`, `text-teal-600`, `shadow-[var(--shadow-card)]` exist).
- **SQLite via better-sqlite3** (`src/lib/db.ts` → `db, all, get, run, tx`). Server-side ONLY — never import db in client components.
- Auth: session cookie `edupilot_session` (`src/lib/auth.ts` → `auth()`, `hashPassword`, `createSession`).
- i18n: `src/lib/i18n/dictionaries/{ar,fr,en}.ts` flat key maps; default language Arabic (`dir=rtl`).
- Icons: `lucide-react`. Charts: `recharts` (client components only).
- Fonts: already loaded in root layout (Inter, Plus Jakarta Sans, Cairo, IBM Plex Sans Arabic).

## Golden rules

1. **Next 16: `cookies()` / `headers()` / `params` are async** — always `await`.
2. Every API route: `const user = await auth();` then permission check via `guard(user, "perm")` from `src/lib/permissions.ts`, then scoped queries. Never trust client input for scope: teachers see only classes in `teacher_assignments`, parents only children in `student_parent_links` (`teacherClassIds(user)`, `parentStudentIds(user)` helpers exist).
3. **API envelope**: success `{ ok: true, data }`, failure `{ ok: false, code, message }` with proper HTTP status. Use `ok()` / `fail()` from `src/lib/permissions.ts`.
4. **Mutations accept `clientUuid`** (idempotency) and optional `baseUpdatedAt` (conflict detection). Before applying an UPDATE: if `body.baseUpdatedAt` and stored `row.updated_at > baseUpdatedAt` → return `fail("conflict", 409)` + `data.serverVersion`. For creates: if `clientUuid` was already applied (check `sync_log` or a `client_uuid` unique column like `payments.client_uuid`) → return `{ ok: true, data: { duplicate: true } }`. This is what makes offline replay duplicate-free. Route files referenced by `/api/sync/push` (`src/app/api/sync/push/route.ts` ROUTES map) must be statically imported there — add your module to that map.
5. Financial history is **never DELETEd**; invoices are voided (`status='void'`), students/teachers/parents are archived (`archived=1` / `status='archived'`).
6. **Audit log** every mutation: `auditLog(user.id, "create"|"update"|"archive"|"delete", entity, id, {fields})` — never log medical notes or personal identifiers beyond names.
7. Numbers come from `nextNumber(counter, prefix)` (`src/lib/auth.ts`) for student_no / receipt_no / invoice_no / codes.
8. Translation: use EXISTING dictionary keys first (`t("students.title")` etc.); if you need new keys, add them to ALL THREE dictionary files (ar, fr, en) with professional translations — never leave a key untranslated.
9. Use logical CSS properties in Tailwind (`ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start`, `text-end`, `start-0`, `end-0`) so RTL flips correctly. Numbers/dates localized via `useLang()` → `fmtDate/fmtNumber/fmtMoney`.
10. Lists: use `<DataTable>` (`src/components/ui/data-table.tsx`); forms use `<Field>, <Input>, <Select>, <Textarea>` (`field.tsx`); modals `<Modal>/<ConfirmDialog>`; toasts via `useAction()` from `src/components/providers/app-provider.tsx`; fetch with `apiFetch` from `src/lib/offline.ts` (auto-offline-queue for mutations).
11. Client pages: `"use client"` + `useLang()` + `useEffect` data fetch + loading skeletons (`<Skeleton>`) + empty states (`<EmptyState>`). Keep page components under ~400 lines; factor lists/dialogs into local components in the same file.
12. Print pages live under `/print/*` with `.print-page` container + `no-print` on buttons; print CSS exists globally. CSV exports: API route with `?format=csv` returning `text/csv` + BOM.

## DB schema summary (`src/db/migrations/0001_init.sql` + `0002_upgrade.sql`)

Tables: settings(key,value) · users(role super_admin|admin|teacher|parent, teacher_id, parent_id, is_demo) · sessions · counters · academic_years · terms(academic_year_id) · grade_levels · subjects(code,name_en/fr/ar,coefficient) · teachers(employee_no) · classes(name,grade_level_id,academic_year_id,room,capacity,homeroom_teacher_id,archived) · teacher_assignments(teacher_id,class_id,subject_id,academic_year_id UNIQUE) · timetable_sessions(day_of_week 1=Mon..6=Sat, start_time 'HH:MM', room, **locked**) · parents(code) · students(student_no UNIQUE, class_id, status, medical_notes) · student_parent_links(student_id,parent_id UNIQUE,is_primary,financial_responsibility) · attendance_records(student_id,class_id,session_id?,date,status present|absent|late|excused, UNIQUE(student,date,COALESCE(session,0))) · assignments(class_id,subject_id,teacher_id,due_date,status) · assignment_attachments · assignment_submissions(assignment_id,student_id) · grade_categories(code exam|quiz|homework|participation|project) · grades(student_id,subject_id,class_id,term_id,category_id,score,max_score default 20,coefficient,exam_date) · fee_structures(type,amount,academic_year_id,grade_level_id?,recurring,active) · invoices(invoice_no,student_id,period 'YYYY-MM',status unpaid|partial|paid|void) · invoice_items(invoice_id,label,amount) · payments(receipt_no,student_id,amount,method,date,client_uuid UNIQUE) · payment_allocations(payment_id,invoice_id,amount) · expenses(category salary|rent|electricity|water|supplies|maintenance|transport|other,amount,expense_date) · announcements(audience all|parents|teachers|staff|class,class_id?,priority,author_id) · notifications(user_id,read) · observations(student_id,teacher_id,category,note,visible_to_parent) · documents(owner_type,owner_id) · audit_logs · sync_log(client_uuid UNIQUE) · timestamps: created_at/updated_at TEXT; updated_at auto via triggers.

**Upgrade 0002 tables**: student_qr_codes(student_id, token, token_hash UNIQUE, token_preview, status active|revoked, issued_by, rotated_from — **one active credential per student**, QR contains ONLY the random token) · attendance_scans(token_hash, student_id?, date, result matched|confirmed|duplicate|revoked|unknown, client_uuid UNIQUE — every scan attempt audited) · financial_alerts(kind overdue|large_outstanding|unusual_income_change|unusual_expense_change, dedup_key UNIQUE, status active|dismissed) · student_progress_insights(kind grade_drop|grade_improvement|below_pass_mark|attendance_decline|incomplete_assignments, dedup_key UNIQUE, data JSON, status active|acknowledged) · timetable_constraints(academic_year_id UNIQUE, config JSON: hours/breaks/limits/teacherBusy/subjectHours) · timetable_generations(class_ids JSON, status draft|applied|failed, result JSON, blocker_count) · parent_conversations(student_id,parent_id UNIQUE, last_message_at/preview) · parent_messages(conversation_id, sender_type staff|parent, sent_at, delivered_at, read_at — **receipts set only on server-confirmed fetch by the recipient**, client_uuid UNIQUE) · message_attachments(message_id, base64 data ≤1.5MB) · devices(device_id UNIQUE, user_id, last_seen) · sync_conflicts(entity, client_uuid, client_payload, server_version, status pending|kept_server|kept_client).

**Upgrade 0003 tables**: schools(code,name_en/fr/ar,status) · school_licenses(school_id,plan_id,license_no,status trial|active|suspended,activated_at,expires_at,grace_days,setup_fee,annual_fee) · subscription_plans(code,name,max_admins/teachers/parents/students/devices,setup_fee,annual_fee,price_note,active) · subscription_history(school_id,license_id,old_plan_id,new_plan_id,action,note,actor_id) · invitations(user_id,kind,token_hash,expires_at,single-use) · login_attempts(username,ip,success) — **Upgrade 0004**: every domain table gains `school_id` + tenant indexes; `settings` becomes `UNIQUE(school_id,key)`; `users.perm_profile` (owner|accountant|receptionist) — **Upgrade 0005**: `schools.subscription_status` (active|inactive|suspended, default active — the Super Admin lever), `subscription_plans.setup_fee/annual_fee` + license fee snapshots (500 MAD setup + 600 MAD/year defaults), and the single seeded platform Super Admin account (`touilebabdelmounim74`, role `super_admin`, `must_change_password=1`; login works with email or username).

**Demo safety**: seeded rows carry `is_demo=1`; `resetDemo()` deletes exactly those rows. New mutations must propagate `is_demo` when the acting user is demo (`user.is_demo`) or when operating on demo records.

**School settings** via `getSettings()` (school_name_ar/fr/en, currency, currency_symbol, tz, current_academic_year_id, grade_max, pass_mark, rounding, demo_mode).

## App routes map

- `/login`, `/setup` (wizard), `/profile` — done.
- `/admin/*` layout exists (auth guard + PortalShell). Nav items defined in `src/app/admin/layout.tsx`.
- `/teacher/*`, `/parent/*` layouts exist.
- `/scan` — QR attendance scanner (teacher + admin).
- API prefix: `/api/*`. Sync replay map: `src/app/api/sync/push/route.ts` — ADD your mutation routes there (static imports), registries in `src/lib/sync-routes/index.ts` (finance, teacher, people, academics, communication, **upgrade**).

## Engines added by upgrade 0002 (pure server-side, no external APIs)

- `src/lib/qr.ts` — credential issue/rotate/revoke + SHA-256 lookup.
- `src/lib/financial-intel.ts` — actuals, aging, behavior, forecast (+assumptions/confidence) and idempotent alert recomputation.
- `src/lib/progress.ts` — transparent rule engine for insights (drops/improvements/attendance/homework), idempotent persistence.
- `src/lib/scheduler.ts` — deterministic timetable solver (grid + hard constraints + blockers + apply honoring locked lessons).
- `src/lib/messaging.ts` — conversation access control (staff teaches the student's class; parent owns the link), server-confirmed receipts.

## Verification (run before finishing your work)

```bash
cd /home/z/my-project/edupilot
npx tsc --noEmit          # must pass
npm run build              # must pass (or at minimum tsc)
```

Report which files you created/modified. Do NOT touch files owned by other modules; do NOT modify globals.css, layout.tsx files, providers, or dictionaries unless adding keys (add to all three languages).
