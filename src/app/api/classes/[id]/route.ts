import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/classes/[id] — class + student roster + subjects taught + timetable.
 *  Read: admins (academics.manage); teachers only for their assigned classes. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const { id } = await ctx.params;
  const classId = Number(id) || 0;
  const SID = schoolIdOf(user);

  if (user.role === "teacher") {
    const allowed = get<{ x: number }>(
      "SELECT 1 x FROM teacher_assignments WHERE teacher_id = ? AND class_id = ? AND school_id = ?",
      [user.teacher_id, classId, SID]
    );
    if (!allowed) return fail("forbidden", 403);
  } else {
    const denied = guard(user, "academics.manage");
    if (denied) return denied;
  }

  const cls = get<Record<string, unknown>>(
    `SELECT c.*, gl.name level_name, ay.name year_name,
       t.first_name || ' ' || t.last_name homeroom_name
     FROM classes c
     JOIN grade_levels gl ON gl.id = c.grade_level_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     LEFT JOIN teachers t ON t.id = c.homeroom_teacher_id
     WHERE c.id = ? AND c.school_id = ?`,
    [classId, SID]
  );
  if (!cls) return fail("not_found", 404);

  const students = all(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.gender, s.birth_date
     FROM students s WHERE s.class_id = ? AND s.status = 'active'
     ORDER BY s.last_name, s.first_name`,
    [classId]
  );
  const subjects = all(
    `SELECT DISTINCT sub.id, sub.code, sub.name_ar, sub.name_fr, sub.name_en, sub.coefficient,
       t.id teacher_id, t.first_name, t.last_name
     FROM teacher_assignments ta
     JOIN subjects sub ON sub.id = ta.subject_id
     JOIN teachers t ON t.id = ta.teacher_id
     WHERE ta.class_id = ? AND ta.academic_year_id = ?
     ORDER BY sub.name_en`,
    [classId, cls.academic_year_id]
  );
  const timetable = all(
    `SELECT ts.id, ts.day_of_week, ts.start_time, ts.end_time, ts.room,
       sub.name_ar subject_ar, sub.name_fr subject_fr, sub.name_en subject_en,
       t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects sub ON sub.id = ts.subject_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.class_id = ?
     ORDER BY ts.day_of_week, ts.start_time`,
    [classId]
  );

  return ok({ class: cls, students, subjects, timetable });
}

interface ClassPatch {
  name?: string;
  grade_level_id?: number;
  academic_year_id?: number;
  room?: string | null;
  capacity?: number;
  homeroom_teacher_id?: number | null;
  baseUpdatedAt?: string;
  clientUuid?: string;
  deviceId?: string;
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const classId = Number(id) || 0;
  const body = (await req.json()) as ClassPatch;
  const SID = schoolIdOf(user);

  const current = get<{ updated_at: string; name: string; academic_year_id: number }>(
    "SELECT updated_at, name, academic_year_id FROM classes WHERE id = ? AND school_id = ?",
    [classId, SID]
  );
  if (!current) return fail("not_found", 404);

  // offline conflict detection
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json(
      { ok: false, code: "conflict", message: "conflict", serverVersion: current.updated_at },
      { status: 409 }
    );
  }
  // idempotency
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const name = body.name !== undefined ? String(body.name).trim() : current.name;
  const yearId = body.academic_year_id !== undefined ? Number(body.academic_year_id) || 0 : current.academic_year_id;
  if (!name || !yearId) return fail("bad_request", 400, "missing_fields");
  const dup = get<{ id: number }>(
    "SELECT id FROM classes WHERE name = ? AND academic_year_id = ? AND id != ? AND school_id = ?",
    [name, yearId, classId, SID]
  );
  if (dup) return fail("duplicate", 409, "class_name_exists");

  const sets: string[] = ["name = ?", "academic_year_id = ?"];
  const values: unknown[] = [name, yearId];
  if (body.grade_level_id !== undefined) {
    if (!Number(body.grade_level_id)) return fail("bad_request", 400, "missing_fields");
    sets.push("grade_level_id = ?");
    values.push(Number(body.grade_level_id));
  }
  if (body.room !== undefined) {
    sets.push("room = ?");
    values.push(body.room ? String(body.room).trim() : null);
  }
  if (body.capacity !== undefined) {
    sets.push("capacity = ?");
    values.push(Number(body.capacity) > 0 ? Number(body.capacity) : 30);
  }
  if (body.homeroom_teacher_id !== undefined) {
    sets.push("homeroom_teacher_id = ?");
    values.push(Number(body.homeroom_teacher_id) || null);
  }

  run(`UPDATE classes SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, classId, SID]);
  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "classes", "update", "applied", classId]
    );
  }
  auditLog(user.id, "update", "class", classId, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id: classId });
}

/** DELETE — soft delete: classes are archived, never removed. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const classId = Number(id) || 0;
  const SID = schoolIdOf(user);

  const current = get<{ name: string }>("SELECT name FROM classes WHERE id = ? AND school_id = ?", [classId, SID]);
  if (!current) return fail("not_found", 404);
  run("UPDATE classes SET archived = 1 WHERE id = ? AND school_id = ?", [classId, SID]);
  auditLog(user.id, "archive", "class", classId, { name: current.name });
  return ok({ id: classId, archived: true });
}
