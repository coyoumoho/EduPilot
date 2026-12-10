import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, hashPassword } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/** GET /api/teachers/[id] — profile + assignments + weekly workload + account. Perm teachers.read. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const yearId = Math.max(0, currentAcademicYearId(SID) ?? 0);

  const teacher = get("SELECT t.* FROM teachers t WHERE t.id = ? AND t.school_id = ?", [id, SID]);
  if (!teacher) return fail("not_found", 404);

  const assignments = all(
    `SELECT ta.id, c.name class_name, s.name_ar subject_ar, s.name_fr subject_fr, s.name_en subject_en, ay.name year_name
     FROM teacher_assignments ta
     JOIN classes c ON c.id = ta.class_id
     JOIN subjects s ON s.id = ta.subject_id
     JOIN academic_years ay ON ay.id = ta.academic_year_id
     WHERE ta.teacher_id = ? AND ta.school_id = ? ORDER BY ay.name DESC, c.name, s.name_ar`,
    [id, SID]
  );
  const workload = get<{ weekly_hours: number; sessions: number }>(
    `SELECT ROUND(COALESCE(SUM((julianday(ts.end_time) - julianday(ts.start_time)) * 24), 0), 2) weekly_hours,
       COUNT(*) sessions
     FROM timetable_sessions ts WHERE ts.teacher_id = ? AND ts.academic_year_id = ? AND ts.school_id = ?`,
    [id, yearId, SID]
  );
  const account = get(
    `SELECT id, username, role, active, must_change_password, last_login_at
     FROM users WHERE teacher_id = ? AND school_id = ? LIMIT 1`,
    [id, SID]
  );
  return ok({ teacher, assignments, workload, account: account ?? null });
}

interface TeacherPatch {
  baseUpdatedAt?: string;
  clientUuid?: string;
  first_name?: string;
  last_name?: string;
  name_ar?: string;
  gender?: "male" | "female";
  email?: string;
  phone?: string;
  address?: string;
  specialization?: string;
  hire_date?: string;
  base_salary?: number;
  action?: "add_assignment" | "remove_assignment" | "create_account" | "archive";
  class_id?: number;
  subject_id?: number;
  assignment_id?: number;
  username?: string;
  password?: string;
}

/** PATCH /api/teachers/[id] — fields + assignment/account actions. Perm teachers.write. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as TeacherPatch;
  const current = get<{ updated_at: string; school_id: number }>("SELECT updated_at, school_id FROM teachers WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // ---------------- actions ----------------
  if (body.action === "add_assignment") {
    const classId = Number(body.class_id);
    const subjectId = Number(body.subject_id);
    if (!classId || !subjectId) return fail("bad_request", 400, "missing_fields");
    if (!get("SELECT id FROM classes WHERE id = ? AND school_id = ?", [classId, SID])) return fail("not_found", 404, "class_not_found");
    if (!get("SELECT id FROM subjects WHERE id = ? AND school_id = ?", [subjectId, SID])) return fail("not_found", 404, "subject_not_found");
    const yearId = currentAcademicYearId(SID);
    if (!yearId) return fail("bad_request", 400, "no_current_year");
    const dup = get(
      "SELECT id FROM teacher_assignments WHERE teacher_id = ? AND class_id = ? AND subject_id = ? AND academic_year_id = ? AND school_id = ?",
      [id, classId, subjectId, yearId, SID]
    );
    if (dup) return fail("assignmentExists", 409);
    run(
      "INSERT INTO teacher_assignments (teacher_id, class_id, subject_id, academic_year_id, is_demo, school_id) VALUES (?,?,?,?,?,?)",
      [id, classId, subjectId, yearId, user.is_demo ? 1 : 0, SID]
    );
    auditLog(user.id, "assign", "teacher", id, { class_id: classId, subject_id: subjectId });
    return ok({ id }, 201);
  }

  if (body.action === "remove_assignment") {
    const assignmentId = Number(body.assignment_id);
    if (!assignmentId) return fail("bad_request", 400, "missing_assignment");
    const res = run("DELETE FROM teacher_assignments WHERE id = ? AND teacher_id = ? AND school_id = ?", [assignmentId, id, SID]);
    if (!res.changes) return fail("not_found", 404, "assignment_not_found");
    auditLog(user.id, "unassign", "teacher", id, { assignment_id: assignmentId });
    return ok({ id });
  }

  if (body.action === "create_account") {
    const username = (body.username ?? "").trim();
    const password = body.password ?? "";
    if (!username) return fail("bad_request", 400, "missing_username");
    if (password.length < 6) return fail("weak_password", 400, "password_too_short");
    if (get("SELECT id FROM users WHERE username = ?", [username])) return fail("users.usernameExists", 409);
    const existingAccount = get<{ id: number }>("SELECT id FROM users WHERE teacher_id = ?", [id]);
    if (existingAccount) return fail("duplicate", 409, "account_exists");
    const teacher = get<{ first_name: string; last_name: string; email: string | null }>(
      "SELECT first_name, last_name, email FROM teachers WHERE id = ?", [id]
    );
    run(
      `INSERT INTO users (username, password_hash, role, full_name, email, active, teacher_id, must_change_password, is_demo, school_id)
       VALUES (?,?,?,?,?,1,?,1,?,?)`,
      [username, hashPassword(password), "teacher", `${teacher?.first_name ?? ""} ${teacher?.last_name ?? ""}`.trim(), teacher?.email ?? null, id, user.is_demo ? 1 : 0, SID]
    );
    const accountId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    auditLog(user.id, "create", "user", accountId, { username, role: "teacher", teacher_id: id });
    return ok({ id, account_id: accountId }, 201);
  }

  if (body.action === "archive") {
    run("UPDATE teachers SET archived = 1 WHERE id = ? AND school_id = ?", [id, SID]);
    auditLog(user.id, "archive", "teacher", id, {});
    return ok({ id, archived: true });
  }

  if (body.action) return fail("bad_request", 400, "unknown_action");

  // ---------------- plain field update ----------------
  const fields = ["first_name", "last_name", "name_ar", "gender", "email", "phone", "address", "specialization", "hire_date", "base_salary"];
  const rec = body as unknown as Record<string, unknown>;
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const f of fields) {
    if (f in rec && rec[f] !== undefined) {
      if (f === "gender" && !["male", "female"].includes(String(rec[f]))) {
        return fail("bad_request", 400, "invalid_gender");
      }
      if (f === "base_salary" && rec[f] !== null && Number(rec[f]) < 0) {
        return fail("bad_request", 400, "invalid_salary");
      }
      sets.push(`${f} = ?`);
      values.push(f === "base_salary" && rec[f] !== null ? Number(rec[f]) : typeof rec[f] === "string" ? String(rec[f]).trim() : rec[f]);
    }
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE teachers SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  auditLog(user.id, "update", "teacher", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** DELETE /api/teachers/[id] — soft archive. Perm teachers.write. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const current = get<{ employee_no: string; school_id: number }>("SELECT employee_no, school_id FROM teachers WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  run("UPDATE teachers SET archived = 1 WHERE id = ? AND school_id = ?", [id, SID]);
  auditLog(user.id, "archive", "teacher", id, { employee_no: current.employee_no });
  return ok({ id, archived: true });
}
