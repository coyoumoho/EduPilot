/**
 * EduPilot — Hostinger Central Sync Engine (Upgrade 0008)
 * =======================================================
 *
 * Bi-directional synchronization between the local SQLite database (the
 * desktop app's own store) and the central MySQL backend on Hostinger.
 *
 *   PUSH  — `pushPending()` reads every row in `sync_log` whose `status`
 *           is 'applied' (i.e. the mutation was applied locally) and whose
 *           `hostinger_pushed_at` is NULL, batches them into a single JSON
 *           payload, and POSTs them to `${HOSTINGER_URL}/api/sync/push`.
 *           The Hostinger PHP endpoint upserts each entity into MySQL. On a
 *           200 response the rows are marked pushed; on a network failure
 *           they remain queued and the next cycle retries them.
 *
 *   PULL  — `pullChanges()` GETs `${HOSTINGER_URL}/api/sync/pull?since=`
 *           with the timestamp of the last successful pull (persisted in
 *           `settings` under `hostinger_pull_cursor`). The Hostinger
 *           endpoint returns only rows whose `updated_at` is newer than the
 *           cursor, scoped to the school(s) the local deployment owns. Each
 *           returned row is upserted into the local SQLite via the table's
 *           natural primary key. The cursor is then advanced.
 *
 *   CONTRACT  — the JSON envelope is:
 *
 *     push request:  { schoolId, mutations: SyncMutation[] }
 *     push response: { ok:true,  applied: number, conflicts:[] }
 *
 *     pull request:  GET ?since=ISO8601&schoolId=N
 *     pull response: { ok:true, cursor: ISO8601, data: { table: Row[] } }
 *
 *   SECURITY  — every request carries the deployment's `HOSTINGER_TOKEN`
 *               (a shared secret issued by the Super Admin on the Hostinger
 *               console). The Hostinger PHP rejects any request whose token
 *               does not match `config.php`. Mutations are scoped to the
 *               schoolId the local deployment owns — cross-school writes
 *               are rejected with 403.
 *
 *   SCHEDULING — see `src/components/providers/app-provider.tsx`. The browser
 *                pings `/api/sync/hostinger/tick` every 5 minutes (online)
 *                and immediately after every successful outbox replay. The
 *                tick route calls `pushPending()` then `pullChanges()`.
 *
 *   GRACEFUL DEGRADATION — when `HOSTINGER_URL` is unset (e.g. during local
 *                development or first launch before the Super Admin has
 *                configured the backend), every function returns
 *                `{ ok: false, code: 'hostinger_not_configured' }` without
 *                touching the network. The desktop continues to operate as
 *                its own backend (the existing standalone path).
 */
import { all, get, run, tx } from "./db";
import { auditLog } from "./auth";
import { DATA_DIR } from "./db";
import fs from "fs";
import path from "path";

// ------------------------------------------------------------------ config

const HOSTINGER_URL_FILE = path.join(DATA_DIR, "hostinger-url.txt");
const HOSTINGER_TOKEN_FILE = path.join(DATA_DIR, "hostinger-token.txt");
const HOSTINGER_SCHOOL_ID_FILE = path.join(DATA_DIR, "hostinger-school-id.txt");

/** Configured Hostinger backend base URL, or null. Sources (in order):
 *  EDUPILOT_HOSTINGER_URL env → <data>/hostinger-url.txt (one line). */
export function getHostingerUrl(): string | null {
  let url = process.env.EDUPILOT_HOSTINGER_URL?.trim();
  if (!url) {
    try {
      url = fs.readFileSync(HOSTINGER_URL_FILE, "utf8").split(/\r?\n/)[0]?.trim();
    } catch {
      /* not configured */
    }
  }
  if (!url) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  return url.replace(/\/+$/, "");
}

/** Shared secret the Super Admin issued for this deployment. */
export function getHostingerToken(): string {
  const env = process.env.EDUPILOT_HOSTINGER_TOKEN?.trim();
  if (env) return env;
  try {
    return fs.readFileSync(HOSTINGER_TOKEN_FILE, "utf8").split(/\r?\n/)[0]?.trim() || "";
  } catch {
    return "";
  }
}

/** The schoolId this local deployment syncs against on the central backend.
 *  Default 1 — single-school deployments don't need to override it. */
export function getHostingerSchoolId(): number {
  const env = process.env.EDUPILOT_HOSTINGER_SCHOOL_ID?.trim();
  if (env && /^\d+$/.test(env)) return Number(env);
  try {
    const v = fs.readFileSync(HOSTINGER_SCHOOL_ID_FILE, "utf8").split(/\r?\n/)[0]?.trim();
    if (v && /^\d+$/.test(v)) return Number(v);
  } catch {
    /* default */
  }
  return 1;
}

/** True when a Hostinger backend URL is configured. False → standalone mode. */
export function isHostingerConfigured(): boolean {
  return getHostingerUrl() !== null;
}

// ----------------------------------------------------------------- types

export interface SyncMutation {
  clientUuid: string;
  entity: string; // URL path, e.g. /api/payments
  operation: "create" | "update" | "delete";
  payload: Record<string, unknown>;
  appliedAt: string; // ISO timestamp from sync_log.created_at
  schoolId: number;
}

export interface HostingerSyncResult {
  ok: boolean;
  code?: string;
  pushed?: number;
  pulled?: number;
  cursor?: string;
  conflicts?: number;
  message?: string;
}

interface PushResponse {
  ok: boolean;
  code?: string;
  applied?: number;
  conflicts?: unknown[];
  message?: string;
}

interface PullResponse {
  ok: boolean;
  code?: string;
  cursor?: string;
  data?: Record<string, Record<string, unknown>[]>;
  message?: string;
}

// --------------------------------------------------------- pending mutations

/** Read applied-but-unpushed mutations from sync_log, oldest first.
 *  Caps at 200 per cycle to keep payloads reasonable. */
function pendingMutations(schoolId: number): SyncMutation[] {
  const rows = all<{
    client_uuid: string;
    entity: string;
    operation: string;
    payload: string;
    created_at: string;
    school_id: number;
  }>(
    `SELECT client_uuid, entity, operation, payload, created_at, school_id
     FROM sync_log
     WHERE status = 'applied'
       AND (school_id = ? OR school_id IS NULL)
       AND client_uuid NOT IN (SELECT client_uuid FROM hostinger_push_log WHERE pushed_at IS NOT NULL)
     ORDER BY created_at ASC
     LIMIT 200`,
    [schoolId]
  );
  return rows.map((r) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(r.payload || "{}");
    } catch {
      /* keep empty */
    }
    return {
      clientUuid: r.client_uuid,
      entity: r.entity,
      operation: (r.operation === "patch" || r.operation === "put" ? "update" : r.operation) as SyncMutation["operation"],
      payload,
      appliedAt: r.created_at,
      schoolId: r.school_id ?? schoolId,
    };
  });
}

function markPushed(clientUuids: string[]): void {
  if (clientUuids.length === 0) return;
  const placeholders = clientUuids.map(() => "?").join(",");
  // upsert into hostinger_push_log
  for (const uuid of clientUuids) {
    run(
      `INSERT INTO hostinger_push_log (client_uuid, pushed_at, pushed_by)
       VALUES (?, datetime('now'), 'hostinger-sync')
       ON CONFLICT(client_uuid) DO UPDATE SET pushed_at = datetime('now')`,
      [uuid]
    );
  }
  void placeholders;
}

// ------------------------------------------------------------ table upserts

/** Map of pull table → upsert function. Each function receives a row and
 *  writes it into the local SQLite. The local row's updated_at is set to the
 *  server's updated_at so the next pull's `since` cursor stays monotonic.
 *  Foreign-key school_id is enforced by the WHERE clause in the pull query
 *  on the Hostinger side, so we trust the school_id field on each row. */
type UpsertFn = (row: Record<string, unknown>) => void;

const UPSERTS: Record<string, UpsertFn> = {
  teachers: (row) =>
    run(
      `INSERT INTO teachers (id, employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization, hire_date, base_salary, archived, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         employee_no=excluded.employee_no, first_name=excluded.first_name, last_name=excluded.last_name,
         name_ar=excluded.name_ar, gender=excluded.gender, email=excluded.email, phone=excluded.phone,
         address=excluded.address, specialization=excluded.specialization, hire_date=excluded.hire_date,
         base_salary=excluded.base_salary, archived=excluded.archived, school_id=excluded.school_id,
         updated_at=excluded.updated_at`,
      [
        row.id, row.employee_no, row.first_name, row.last_name, row.name_ar, row.gender,
        row.email, row.phone, row.address, row.specialization, row.hire_date, row.base_salary,
        row.archived ? 1 : 0, row.school_id, row.updated_at,
      ]
    ),
  parents: (row) =>
    run(
      `INSERT INTO parents (id, code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address, occupation, custody_note, archived, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         code=excluded.code, first_name=excluded.first_name, last_name=excluded.last_name,
         name_ar=excluded.name_ar, relationship=excluded.relationship, phone=excluded.phone,
         phone_2=excluded.phone_2, email=excluded.email, address=excluded.address,
         occupation=excluded.occupation, custody_note=excluded.custody_note, archived=excluded.archived,
         school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [
        row.id, row.code, row.first_name, row.last_name, row.name_ar, row.relationship,
        row.phone, row.phone_2, row.email, row.address, row.occupation, row.custody_note,
        row.archived ? 1 : 0, row.school_id, row.updated_at,
      ]
    ),
  students: (row) =>
    run(
      `INSERT INTO students (id, student_no, first_name, last_name, name_ar, gender, birth_date, class_id, status, medical_notes, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         student_no=excluded.student_no, first_name=excluded.first_name, last_name=excluded.last_name,
         name_ar=excluded.name_ar, gender=excluded.gender, birth_date=excluded.birth_date,
         class_id=excluded.class_id, status=excluded.status, medical_notes=excluded.medical_notes,
         school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [
        row.id, row.student_no, row.first_name, row.last_name, row.name_ar, row.gender,
        row.birth_date, row.class_id, row.status, row.medical_notes, row.school_id, row.updated_at,
      ]
    ),
  classes: (row) =>
    run(
      `INSERT INTO classes (id, name, grade_level_id, academic_year_id, room, capacity, homeroom_teacher_id, archived, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         name=excluded.name, grade_level_id=excluded.grade_level_id, academic_year_id=excluded.academic_year_id,
         room=excluded.room, capacity=excluded.capacity, homeroom_teacher_id=excluded.homeroom_teacher_id,
         archived=excluded.archived, school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [
        row.id, row.name, row.grade_level_id, row.academic_year_id, row.room, row.capacity,
        row.homeroom_teacher_id, row.archived ? 1 : 0, row.school_id, row.updated_at,
      ]
    ),
  subjects: (row) =>
    run(
      `INSERT INTO subjects (id, code, name_en, name_fr, name_ar, coefficient, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         code=excluded.code, name_en=excluded.name_en, name_fr=excluded.name_fr, name_ar=excluded.name_ar,
         coefficient=excluded.coefficient, school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [row.id, row.code, row.name_en, row.name_fr, row.name_ar, row.coefficient, row.school_id, row.updated_at]
    ),
  announcements: (row) =>
    run(
      `INSERT INTO announcements (id, title, body, audience, class_id, priority, publish_date, expiry_date, author_id, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         title=excluded.title, body=excluded.body, audience=excluded.audience, class_id=excluded.class_id,
         priority=excluded.priority, publish_date=excluded.publish_date, expiry_date=excluded.expiry_date,
         author_id=excluded.author_id, school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [
        row.id, row.title, row.body, row.audience, row.class_id, row.priority,
        row.publish_date, row.expiry_date, row.author_id, row.school_id, row.updated_at,
      ]
    ),
  payments: (row) =>
    run(
      `INSERT INTO payments (id, receipt_no, student_id, amount, method, payment_date, notes, client_uuid, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         receipt_no=excluded.receipt_no, student_id=excluded.student_id, amount=excluded.amount,
         method=excluded.method, payment_date=excluded.payment_date, notes=excluded.notes,
         school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [
        row.id, row.receipt_no, row.student_id, row.amount, row.method,
        row.payment_date, row.notes, row.client_uuid, row.school_id, row.updated_at,
      ]
    ),
  expenses: (row) =>
    run(
      `INSERT INTO expenses (id, category, description, amount, expense_date, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         category=excluded.category, description=excluded.description, amount=excluded.amount,
         expense_date=excluded.expense_date, school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [row.id, row.category, row.description, row.amount, row.expense_date, row.school_id, row.updated_at]
    ),
  invoices: (row) =>
    run(
      `INSERT INTO invoices (id, invoice_no, student_id, period, issue_date, due_date, status, school_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         invoice_no=excluded.invoice_no, student_id=excluded.student_id, period=excluded.period,
         issue_date=excluded.issue_date, due_date=excluded.due_date, status=excluded.status,
         school_id=excluded.school_id, updated_at=excluded.updated_at`,
      [row.id, row.invoice_no, row.student_id, row.period, row.issue_date, row.due_date, row.status, row.school_id, row.updated_at]
    ),
};

// ----------------------------------------------------------------- engine

/** Push locally-applied mutations to the Hostinger backend. Best-effort:
 *  a network failure leaves the rows queued for the next cycle. */
export async function pushPending(): Promise<HostingerSyncResult> {
  const url = getHostingerUrl();
  if (!url) return { ok: false, code: "hostinger_not_configured" };
  const token = getHostingerToken();
  const schoolId = getHostingerSchoolId();
  const mutations = pendingMutations(schoolId);
  if (mutations.length === 0) return { ok: true, pushed: 0 };

  try {
    const res = await fetch(`${url}/api/sync/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hostinger-Token": token },
      body: JSON.stringify({ schoolId, mutations }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, code: `http_${res.status}`, message: `Hostinger push failed: HTTP ${res.status}` };
    }
    const json = (await res.json()) as PushResponse;
    if (!json.ok) {
      return { ok: false, code: json.code ?? "push_failed", message: json.message };
    }
    // Mark every mutation we sent as pushed — the backend reports conflicts
    // separately; pushed ones are considered accepted.
    markPushed(mutations.map((m) => m.clientUuid));
    auditLog(null, "hostinger_push", "sync", undefined, { count: mutations.length, applied: json.applied ?? mutations.length });
    return { ok: true, pushed: mutations.length, conflicts: json.conflicts?.length ?? 0 };
  } catch (err) {
    return { ok: false, code: "network_error", message: String((err as Error).message || err) };
  }
}

/** Pull changes from the Hostinger backend since the last cursor. */
export async function pullChanges(): Promise<HostingerSyncResult> {
  const url = getHostingerUrl();
  if (!url) return { ok: false, code: "hostinger_not_configured" };
  const token = getHostingerToken();
  const schoolId = getHostingerSchoolId();
  const cursor = getPullCursor();

  try {
    const u = new URL(`${url}/api/sync/pull`);
    u.searchParams.set("since", cursor);
    u.searchParams.set("schoolId", String(schoolId));
    const res = await fetch(u, {
      method: "GET",
      headers: { "X-Hostinger-Token": token },
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, code: `http_${res.status}`, message: `Hostinger pull failed: HTTP ${res.status}` };
    }
    const json = (await res.json()) as PullResponse;
    if (!json.ok) {
      return { ok: false, code: json.code ?? "pull_failed", message: json.message };
    }
    const data = json.data ?? {};
    let total = 0;
    let conflicts = 0;
    // Apply each table's rows in dependency order
    const order = ["subjects", "classes", "teachers", "parents", "students", "invoices", "payments", "expenses", "announcements"];
    for (const table of order) {
      const rows = data[table];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const upsert = UPSERTS[table];
        if (!upsert) continue;
        try {
          upsert(row);
          total++;
        } catch {
          conflicts++;
        }
      }
    }
    // Apply any remaining tables not in the ordered list
    for (const [table, rows] of Object.entries(data)) {
      if (order.includes(table)) continue;
      if (!Array.isArray(rows)) continue;
      const upsert = UPSERTS[table];
      if (!upsert) continue;
      for (const row of rows) {
        try {
          upsert(row);
          total++;
        } catch {
          conflicts++;
        }
      }
    }
    // Advance the cursor
    if (json.cursor) setPullCursor(json.cursor);
    auditLog(null, "hostinger_pull", "sync", undefined, { count: total, cursor: json.cursor ?? cursor });
    return { ok: true, pulled: total, cursor: json.cursor ?? cursor, conflicts };
  } catch (err) {
    return { ok: false, code: "network_error", message: String((err as Error).message || err) };
  }
}

/** Convenience: run push then pull in one cycle (used by the tick route). */
export async function runCycle(): Promise<HostingerSyncResult> {
  const push = await pushPending();
  if (!push.ok && push.code !== "hostinger_not_configured") {
    // still attempt pull — they are independent
  }
  const pull = await pullChanges();
  return {
    ok: push.ok || pull.ok,
    pushed: push.pushed ?? 0,
    pulled: pull.pulled ?? 0,
    cursor: pull.cursor,
    conflicts: (push.conflicts ?? 0) + (pull.conflicts ?? 0),
    code: !push.ok && !pull.ok ? push.code ?? pull.code : undefined,
    message: [push.message, pull.message].filter(Boolean).join(" | ") || undefined,
  };
}

// ----------------------------------------------------------------- cursor

const CURSOR_KEY = "hostinger_pull_cursor";

function getPullCursor(): string {
  // Cursor is global (not per-school) because a single Hostinger endpoint
  // returns rows for the schoolId the deployment is configured for.
  const row = get<{ value: string }>("SELECT value FROM settings WHERE school_id = 0 AND key = ?", [CURSOR_KEY]);
  return row?.value ?? "1970-01-01T00:00:00Z";
}

function setPullCursor(value: string): void {
  run(
    "INSERT INTO settings (school_id, key, value) VALUES (0, ?, ?) ON CONFLICT(school_id, key) DO UPDATE SET value = excluded.value",
    [CURSOR_KEY, value]
  );
}

// ------------------------------------------------------------- provisioning

/** Persist the Hostinger backend configuration (called by the Super Admin
 *  settings page or by writing the files directly during deployment). */
export function configureHostinger(url: string, token: string, schoolId: number): void {
  const cleanUrl = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(cleanUrl)) throw new Error("Hostinger URL must start with http:// or https://");
  if (!token.trim()) throw new Error("Hostinger token must not be empty");
  if (!Number.isInteger(schoolId) || schoolId <= 0) throw new Error("schoolId must be a positive integer");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(HOSTINGER_URL_FILE, cleanUrl + "\n", { mode: 0o600 });
  fs.writeFileSync(HOSTINGER_TOKEN_FILE, token.trim() + "\n", { mode: 0o600 });
  fs.writeFileSync(HOSTINGER_SCHOOL_ID_FILE, String(schoolId) + "\n", { mode: 0o600 });
  auditLog(null, "hostinger_configured", "sync", undefined, { url: cleanUrl, schoolId });
}

/** Wipe the Hostinger configuration (returns to standalone mode). */
export function clearHostingerConfig(): void {
  for (const f of [HOSTINGER_URL_FILE, HOSTINGER_TOKEN_FILE, HOSTINGER_SCHOOL_ID_FILE]) {
    try { fs.unlinkSync(f); } catch { /* gone */ }
  }
  auditLog(null, "hostinger_cleared", "sync");
}

/** Status snapshot for the Super Admin dashboard / settings page. */
export function hostingerStatus(): {
  configured: boolean;
  url: string | null;
  schoolId: number;
  pendingPush: number;
  lastPullCursor: string;
} {
  return {
    configured: isHostingerConfigured(),
    url: getHostingerUrl(),
    schoolId: getHostingerSchoolId(),
    pendingPush: pendingMutations(getHostingerSchoolId()).length,
    lastPullCursor: getPullCursor(),
  };
}
