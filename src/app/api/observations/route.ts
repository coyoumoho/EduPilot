import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds, parentStudentIds, parseIntDef } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/** Observations (behaviour notes). Teachers see students of their assigned
 *  classes; parents only see visible_to_parent = 1 rows for their children. */

const CATEGORIES = ["positive", "concern", "neutral"] as const;

/** GET /api/observations?student_id=&class_id=&limit= */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const studentId = Number(p.get("student_id")) || null;
  const classId = Number(p.get("class_id")) || null;
  const limit = Math.min(200, parseIntDef(p.get("limit"), 50));

  const where: string[] = ["o.school_id = ?"];
  const params: unknown[] = [SID];

  if (user.role === "teacher" && user.teacher_id) {
    const ids = teacherClassIds(user);
    where.push(`s.class_id IN (${ids.join(",")})`);
  } else if (user.role === "parent" && user.parent_id) {
    const mine = parentStudentIds(user);
    where.push(`o.student_id IN (${mine.join(",")}) AND o.visible_to_parent = 1`);
  } else if (user.role !== "super_admin" && user.role !== "admin") {
    return fail("forbidden", 403);
  }

  if (classId) {
    where.push("s.class_id = ?");
    params.push(classId);
  }
  if (studentId) {
    where.push("o.student_id = ?");
    params.push(studentId);
  }

  const rows = all<{
    id: number;
    student_id: number;
    student_no: string;
    student_name: string;
    class_name: string | null;
    teacher_name: string;
    subject_id: number | null;
    subject_ar: string | null;
    subject_en: string | null;
    subject_fr: string | null;
    date: string;
    category: string;
    note: string;
    visible_to_parent: number;
    created_at: string;
  }>(
    `SELECT o.id, o.student_id, s.student_no, s.first_name || ' ' || s.last_name student_name,
       c.name class_name, t.first_name || ' ' || t.last_name teacher_name,
       o.subject_id, sub.name_ar subject_ar, sub.name_en subject_en, sub.name_fr subject_fr,
       o.date, o.category, o.note, o.visible_to_parent, o.created_at
     FROM observations o
     JOIN students s ON s.id = o.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     JOIN teachers t ON t.id = o.teacher_id
     LEFT JOIN subjects sub ON sub.id = o.subject_id
     WHERE ${where.join(" AND ")}
     ORDER BY o.date DESC, o.id DESC
     LIMIT ?`,
    [...params, limit]
  );

  return ok({ rows });
}

interface ObsInput {
  student_id: number;
  subject_id?: number | null;
  category?: string;
  note?: string;
  visible_to_parent?: boolean | number;
  date?: string;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/observations — add an observation for a student in one of the
 *  teacher's assigned classes. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "observations.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as ObsInput | null;
  if (!body || !body.student_id || !body.note?.trim() || !body.category) {
    return fail("bad_request", 400, "missing_fields");
  }
  if (!CATEGORIES.includes(body.category as (typeof CATEGORIES)[number])) {
    return fail("bad_request", 400, "invalid_category");
  }

  // observations are authored by teachers (schema requires teacher_id)
  if (!user.teacher_id) return fail("bad_request", 400, "teacher_profile_required");

  const st = get<{ class_id: number | null }>("SELECT class_id FROM students WHERE id = ? AND status = 'active' AND school_id = ?", [body.student_id, SID]);
  if (!st) return fail("not_found", 404);
  if (user.role === "teacher" && !teacherClassIds(user).includes(st.class_id ?? 0)) {
    return fail("forbidden", 403);
  }

  const visible = body.visible_to_parent === undefined ? 1 : body.visible_to_parent ? 1 : 0;
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : schoolToday(SID);

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const result = run(
    `INSERT INTO observations (student_id, teacher_id, subject_id, date, category, note, visible_to_parent, client_uuid, is_demo, school_id)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      body.student_id,
      user.teacher_id,
      body.subject_id ? Number(body.subject_id) : null,
      date,
      body.category,
      body.note.trim().slice(0, 2000),
      visible,
      body.clientUuid ?? null,
      user.is_demo ? 1 : 0,
      SID,
    ]
  );
  const id = Number(result.lastInsertRowid);

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "observations", "create", "applied", id]
    );
  }
  // audit: never log the note content itself
  auditLog(user.id, "create", "observation", id, { student_id: body.student_id, category: body.category });
  return ok({ id }, 201);
}
