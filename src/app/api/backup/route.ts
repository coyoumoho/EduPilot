import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run, tx, db } from "@/lib/db";

/**
 * Backup & restore — full JSON dump of every data table.
 *
 * Security decisions:
 * - `sessions` is NEVER exported (bearer tokens must not leave the server).
 * - `users` rows are exported INCLUDING `password_hash`: these are bcrypt
 *   digests, never plaintext, and a usable restore (accounts still able to
 *   sign in) requires them. The file must still be stored securely.
 * - `notifications`, `sync_log` and `schema_migrations` are neither exported
 *   nor restored (device/session state, not school data).
 * - `counters` are included so document numbers (S-…, P-…, T-…) continue
 *   instead of restarting at 1 after a restore.
 */

const TABLES = [
  // parent-first INSERT order (FK safe — see restore)
  "settings", "counters",
  "academic_years", "terms", "grade_levels", "subjects", "grade_categories",
  "teachers", "parents", "users",
  "classes", "fee_structures",
  "teacher_assignments", "timetable_constraints", "timetable_sessions", "timetable_generations",
  "students", "student_qr_codes", "student_parent_links",
  "attendance_records", "attendance_scans", "assignments", "assignment_attachments", "assignment_submissions", "grades", "student_progress_insights",
  "invoices", "invoice_items", "payments", "payment_allocations", "expenses", "financial_alerts",
  "parent_conversations", "parent_messages", "message_attachments",
  "announcements", "observations", "documents", "audit_logs",
  "devices", "sync_conflicts",
] as const;
type TableName = (typeof TABLES)[number];

/** Children-first DELETE order (FK safe). Note: `users` is a CHILD of teachers/parents
 *  (users.teacher_id / users.parent_id FKs) so it must be deleted BEFORE them,
 *  while it must be INSERTED after them — hence two explicit orders. */
const DELETE_ORDER = [
  "sync_log", "notifications", "sessions", // device/session state — never restored
  "sync_conflicts", "devices",
  "message_attachments", "parent_messages", "parent_conversations", // children of users/students/parents
  "audit_logs", "documents", "observations", "announcements", // children of users
  "users", // child of teachers + parents
  "financial_alerts", "expenses", "payment_allocations", "payments", "invoice_items", "invoices", "grades",
  "student_progress_insights", "assignment_submissions", "assignment_attachments", "assignments", "attendance_scans", "attendance_records",
  "student_qr_codes", "student_parent_links", "students", "timetable_generations", "timetable_sessions", "timetable_constraints", "teacher_assignments",
  "fee_structures", "classes", "teachers", "parents",
  "subjects", "grade_levels", "terms", "academic_years", "grade_categories",
  "counters", "settings",
] as const;

interface BackupPayload {
  version: number;
  exported_at?: string;
  tables: Partial<Record<TableName, Record<string, unknown>[]>>;
}

/** GET /api/backup?action=export — downloadable full JSON dump. Perm backup.manage (super_admin). */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "backup.manage");
  if (denied) return denied;
  if (user.role !== "super_admin") return fail("forbidden", 403);

  if (req.nextUrl.searchParams.get("action") !== "export") {
    return fail("bad_request", 400, "unknown_action");
  }

  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const t of TABLES) tables[t] = all(`SELECT * FROM ${t}`);
  const dump = { version: 1, exported_at: new Date().toISOString(), tables };

  return new NextResponse(JSON.stringify(dump, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="edupilot-backup.json"`,
    },
  });
}

function insertRows(table: TableName, rows: Record<string, unknown>[]): number {
  if (!rows.length) return 0;
  // only real columns of the target table are ever interpolated into SQL
  const tableCols = all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
  const allowed = new Set(tableCols);
  let inserted = 0;
  for (const r of rows) {
    const cols = Object.keys(r).filter((c) => allowed.has(c));
    if (!cols.length) continue;
    const stmt = db.prepare(
      `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`
    );
    stmt.run(...cols.map((c) => r[c] ?? null));
    inserted++;
  }
  return inserted;
}

/** POST /api/backup — restore {payload}: replaces ALL current data inside ONE transaction. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "backup.manage");
  if (denied) return denied;
  if (user.role !== "super_admin") return fail("forbidden", 403);

  const body = (await req.json().catch(() => null)) as { payload?: BackupPayload } | null;
  const payload = body?.payload;
  if (!payload || payload.version !== 1 || !payload.tables || typeof payload.tables !== "object" || !Array.isArray(payload.tables.users)) {
    return fail("backup.invalidFile", 400);
  }
  // structural check: every provided table must be a known table of rows
  for (const [t, rows] of Object.entries(payload.tables)) {
    if (!TABLES.includes(t as TableName) || !Array.isArray(rows)) return fail("backup.invalidFile", 400);
  }

  const counts: Record<string, number> = {};

  tx(() => {
    // 1) wipe current data (children first)
    for (const t of DELETE_ORDER) run(`DELETE FROM ${t}`);

    // 2) re-insert everything from the backup (parents first)
    for (const t of TABLES) {
      const rows = payload.tables[t as TableName];
      if (!rows || !rows.length) continue;
      counts[t] = insertRows(t as TableName, rows);
    }
  });

  // the acting user may no longer exist after a restore — log with null then
  const stillExists = get("SELECT 1 x FROM users WHERE id = ?", [user.id]);
  auditLog(stillExists ? user.id : null, "restore", "backup", undefined, { counts });

  return ok({ restored: true, counts });
}
