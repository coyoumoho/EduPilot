import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { findConflict, conflictResponse } from "@/lib/timetable";
import { schoolIdOf } from "@/lib/licenses";

const SESSION_QUERY = `
  SELECT ts.id, ts.class_id, ts.subject_id, ts.teacher_id, ts.day_of_week, ts.start_time, ts.end_time,
         ts.room, ts.term_id, ts.academic_year_id, ts.locked,
         s.name_ar subject_ar, s.name_fr subject_fr, s.name_en subject_en,
         c.name class_name, gl.name level_name,
         t.first_name || ' ' || t.last_name teacher_name
  FROM timetable_sessions ts
  JOIN subjects s ON s.id = ts.subject_id
  JOIN classes c ON c.id = ts.class_id
  JOIN grade_levels gl ON gl.id = c.grade_level_id
  JOIN teachers t ON t.id = ts.teacher_id`;

/**
 * GET /api/timetable?class_id= | ?teacher_id=&academic_year_id= | ?child_id= (parents)
 * Access: any authenticated user. Teachers are auto-scoped to their own teacher id;
 * they may view their own timetable or the timetable of their assigned classes.
 * Parents resolve the child's class and only see it when the child is linked to them.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const p = req.nextUrl.searchParams;
  const SID = schoolIdOf(user);
  let classId = Number(p.get("class_id")) || 0;
  let teacherId = Number(p.get("teacher_id")) || 0;
  const childId = Number(p.get("child_id")) || 0;
  const yearId = Number(p.get("academic_year_id")) || currentAcademicYearId(SID) || -1;

  // parents: child must be linked; scope to the child's class
  if (user.role === "parent") {
    const childIds = parentStudentIds(user);
    let cid = childId;
    if (!cid && childIds.length === 1 && childIds[0] !== -1) cid = childIds[0];
    if (!cid || !childIds.includes(cid)) return fail("forbidden", 403);
    const st = get<{ class_id: number }>("SELECT class_id FROM students WHERE id = ? AND school_id = ?", [cid, SID]);
    if (!st || !st.class_id) return ok({ rows: [] });
    classId = st.class_id;
    teacherId = 0;
  }

  // teachers: auto-scope to their own teacher id (client value is ignored);
  // a class timetable is only visible for assigned classes
  if (user.role === "teacher") {
    if (classId) {
      const ids = teacherClassIds(user);
      if (!ids.includes(classId)) return fail("forbidden", 403);
    }
    if (user.teacher_id) teacherId = user.teacher_id;
  }

  const where: string[] = ["ts.school_id = ?"];
  const params: unknown[] = [SID];
  if (classId) {
    where.push("ts.class_id = ?");
    params.push(classId);
  } else if (teacherId) {
    where.push("ts.teacher_id = ?");
    where.push("ts.academic_year_id = ?");
    params.push(teacherId, yearId);
  } else if (user.role === "admin" || user.role === "super_admin") {
    // admin overview without filters: current year
    where.push("ts.academic_year_id = ?");
    params.push(yearId);
  } else {
    return fail("forbidden", 403);
  }

  const rows = all(`${SESSION_QUERY} WHERE ${where.join(" AND ")} ORDER BY ts.day_of_week, ts.start_time`, params);
  return ok({ rows });
}

export interface SessionInput {
  class_id?: number;
  subject_id?: number;
  teacher_id?: number;
  day_of_week?: number;
  start_time?: string;
  end_time?: string;
  room?: string;
  term_id?: number;
  clientUuid?: string;
  deviceId?: string;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const body = (await req.json()) as SessionInput;
  const SID = schoolIdOf(user);

  const classId = Number(body.class_id) || 0;
  const subjectId = Number(body.subject_id) || 0;
  const teacherId = Number(body.teacher_id) || 0;
  const day = Number(body.day_of_week) || 0;
  const start = String(body.start_time ?? "").trim();
  const end = String(body.end_time ?? "").trim();
  const room = body.room ? String(body.room).trim() : null;
  const termId = Number(body.term_id) || null;

  if (!classId || !subjectId || !teacherId) return fail("bad_request", 400, "missing_fields");
  if (day < 1 || day > 6) return fail("bad_request", 400, "invalid_day");
  if (!TIME_RE.test(start) || !TIME_RE.test(end)) return fail("bad_request", 400, "invalid_time");
  if (end <= start) return fail("bad_request", 400, "end_before_start");

  const cls = get<{ academic_year_id: number }>(
    "SELECT academic_year_id FROM classes WHERE id = ? AND school_id = ?",
    [classId, SID]
  );
  if (!cls) return fail("not_found", 404, "class_not_found");
  if (!get<{ x: number }>("SELECT 1 x FROM subjects WHERE id = ? AND school_id = ?", [subjectId, SID])) return fail("not_found", 404, "subject_not_found");
  if (!get<{ x: number }>("SELECT 1 x FROM teachers WHERE id = ? AND school_id = ?", [teacherId, SID])) return fail("not_found", 404, "teacher_not_found");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // server-side conflict detection (teacher / class / room, same year, same day)
  const conflict = findConflict(cls.academic_year_id, day, start, end, classId, teacherId, room, 0, SID);
  if (conflict) return conflictResponse(conflict.kind, conflict.detail);

  const id = tx(() => {
    run(
      `INSERT INTO timetable_sessions (academic_year_id, term_id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [cls.academic_year_id, termId, classId, subjectId, teacherId, day, start, end, room, user.is_demo ? 1 : 0, SID]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "timetable", "create", "applied", id]
    );
  }
  auditLog(user.id, "create", "timetable_session", id, { class_id: classId, day_of_week: day, start_time: start, end_time: end });
  return ok({ id }, 201);
}
