import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";
import type { AuthUser } from "@/lib/auth";

/** Attendance — roster with existing records, month summary, and bulk upsert.
 *  Offline-safe: POST is idempotent via sync_log + clientUuid (registered in
 *  src/lib/sync-routes). Teachers act only on their assigned classes. */

const STATUSES = ["present", "absent", "late", "excused"] as const;
type AttStatus = (typeof STATUSES)[number];

function classAllowed(user: AuthUser, classId: number): boolean {
  if (user.role === "super_admin" || user.role === "admin") return true;
  return teacherClassIds(user).includes(classId);
}

function isDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** GET /api/attendance
 *  - ?class_id=&date=&session_id= → roster + existing records + 14-day history
 *  - ?class_id=&month=YYYY-MM&summary=month → per-day counts for the month
 *  - ?student_id= → recent records of one student (scoped) */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "attendance.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const classId = Number(p.get("class_id")) || 0;
  const studentId = Number(p.get("student_id")) || 0;
  const date = p.get("date") ?? "";
  const sessionId = Number(p.get("session_id")) || null;
  const month = p.get("month") ?? "";

  // ---- one student's history ----
  if (studentId && !classId) {
    const st = get<{ class_id: number | null }>("SELECT class_id FROM students WHERE id = ? AND status = 'active' AND school_id = ?", [studentId, SID]);
    if (!st) return fail("not_found", 404);
    if (!classAllowed(user, st.class_id ?? 0)) return fail("forbidden", 403);
    const rows = all(
      `SELECT id, date, session_id, status, reason, note, created_at
       FROM attendance_records WHERE student_id = ? AND school_id = ? ORDER BY date DESC, id DESC LIMIT 60`,
      [studentId, SID]
    );
    const counts = get<{ present: number; absent: number; late: number; excused: number }>(
      `SELECT SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
              SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
              SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
              SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused
       FROM attendance_records WHERE student_id = ? AND school_id = ?`,
      [studentId, SID]
    );
    return ok({ rows, counts });
  }

  if (!classId) return fail("bad_request", 400, "class_id_required");
  const cls = get<{ id: number; name: string }>("SELECT id, name FROM classes WHERE id = ? AND archived = 0 AND school_id = ?", [classId, SID]);
  if (!cls) return fail("not_found", 404);
  if (!classAllowed(user, classId)) return fail("forbidden", 403);

  // ---- month summary ----
  if (p.get("summary") === "month" && /^\d{4}-\d{2}$/.test(month)) {
    const days = all<{ date: string; present: number; absent: number; late: number; excused: number }>(
      `SELECT date,
         SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
         SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
         SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
         SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused
       FROM attendance_records WHERE class_id = ? AND strftime('%Y-%m', date) = ? AND school_id = ?
       GROUP BY date ORDER BY date`,
      [classId, month, SID]
    );
    return ok({ class: cls, month, days });
  }

  // ---- roster for one date (+ optional session) ----
  if (!isDate(date)) return fail("bad_request", 400, "date_required");

  const sessionMatch = sessionId ? "ar.session_id = ?" : "ar.session_id IS NULL";
  const sessionParams: unknown[] = sessionId ? [sessionId] : [];
  const students = all<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    attendance_id: number | null;
    att_status: string | null;
    reason: string | null;
    note: string | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar,
       ar.id attendance_id, ar.status att_status, ar.reason, ar.note
     FROM students s
     LEFT JOIN attendance_records ar
       ON ar.student_id = s.id AND ar.date = ? AND ${sessionMatch}
     WHERE s.class_id = ? AND s.status = 'active' AND s.school_id = ?
     ORDER BY s.last_name, s.first_name`,
    [date, ...sessionParams, classId, SID]
  );

  // recent daily history for the class (any session) — last 14 recorded days
  const history = all<{ date: string; present: number; absent: number; late: number; excused: number; total: number }>(
    `SELECT date,
       SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
       SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
       SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
       SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused,
       COUNT(*) total
     FROM attendance_records WHERE class_id = ? AND date <= ? AND school_id = ?
     GROUP BY date ORDER BY date DESC LIMIT 14`,
    [classId, date, SID]
  );

  return ok({ class: cls, date, session_id: sessionId, students, history });
}

interface AttEntry {
  student_id: number;
  status: string | null;
  reason?: string | null;
  note?: string | null;
}

interface AttBody {
  class_id: number;
  date: string;
  session_id?: number | null;
  entries: AttEntry[];
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/attendance — bulk upsert for one class + date (+ optional session).
 *  Unique key per entry: (student_id, date, COALESCE(session_id, 0)). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "attendance.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as AttBody | null;
  if (!body || !body.class_id || !isDate(body.date) || !Array.isArray(body.entries)) {
    return fail("bad_request", 400, "missing_fields");
  }
  const classId = Number(body.class_id);
  const cls = get<{ id: number; name: string }>("SELECT id, name FROM classes WHERE id = ? AND archived = 0 AND school_id = ?", [classId, SID]);
  if (!cls) return fail("not_found", 404);
  if (!classAllowed(user, classId)) return fail("forbidden", 403);

  const sessionId = body.session_id ? Number(body.session_id) : null;
  const sessionKey = sessionId ?? 0;

  // students of the class — entries outside the roster are rejected
  const roster = new Set(
    all<{ id: number }>("SELECT id FROM students WHERE class_id = ? AND status = 'active' AND school_id = ?", [classId, SID]).map((r) => r.id)
  );

  const valid: AttEntry[] = [];
  for (const e of body.entries) {
    if (!e || !e.student_id || !e.status) continue; // skip empty statuses
    if (!STATUSES.includes(e.status as AttStatus)) return fail("bad_request", 400, "invalid_status");
    if (!roster.has(Number(e.student_id))) return fail("bad_request", 400, "student_not_in_class");
    valid.push({
      student_id: Number(e.student_id),
      status: e.status,
      reason: e.reason?.toString().slice(0, 500) || null,
      note: e.note?.toString().slice(0, 500) || null,
    });
  }

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const result = tx(() => {
    let updated = 0;
    let inserted = 0;
    const newAbsent: { student_id: number; status: string }[] = [];
    for (const e of valid) {
      const existing = get<{ id: number }>(
        "SELECT id FROM attendance_records WHERE student_id = ? AND date = ? AND COALESCE(session_id, 0) = ? AND school_id = ?",
        [e.student_id, body.date, sessionKey, SID]
      );
      if (existing) {
        run(
          "UPDATE attendance_records SET status = ?, reason = ?, note = ?, recorded_by = ?, updated_at = datetime('now') WHERE id = ? AND school_id = ?",
          [e.status, e.reason, e.note, user.id, existing.id, SID]
        );
        updated++;
      } else {
        run(
          `INSERT INTO attendance_records (student_id, class_id, session_id, date, status, reason, note, recorded_by, is_demo, school_id)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [e.student_id, classId, sessionId, body.date, e.status, e.reason, e.note, user.id, user.is_demo ? 1 : 0, SID]
        );
        inserted++;
        if (e.status === "absent" || e.status === "late") newAbsent.push({ student_id: e.student_id, status: e.status });
      }
    }
    // ---- attendance notifications to the linked parents (local rows, only for
    // NEWLY recorded absences/late arrivals — updates never re-notify) ----
    // titles are i18n KEYS; bodies stay neutral facts (date · status).
    for (const e of newAbsent) {
      const titleKey = e.status === "absent" ? "ntf.attendanceAbsent" : "ntf.attendanceLate";
      run(
        `INSERT INTO notifications (user_id, title, body, type, link, school_id)
         SELECT u.id, ?, ?, 'attendance', '/parent/attendance', ?
         FROM users u
         WHERE u.active = 1 AND u.role = 'parent' AND u.school_id = ?
           AND u.parent_id IN (SELECT parent_id FROM student_parent_links WHERE student_id = ? AND school_id = ?)`,
        [titleKey, `${body.date} · ${e.status}`, SID, SID, e.student_id, SID]
      );
    }
    return { updated, inserted, skipped: body.entries.length - valid.length };
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "attendance", "create", "applied", classId]
    );
  }
  // audit: class + date only — never the students' data
  auditLog(user.id, "create", "attendance", classId, { class_id: classId, date: body.date });
  return ok(result, 201);
}
