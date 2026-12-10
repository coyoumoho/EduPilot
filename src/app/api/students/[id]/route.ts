import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const student = get(
    `SELECT s.*, c.name class_name, gl.name level_name
     FROM students s LEFT JOIN classes c ON c.id=s.class_id LEFT JOIN grade_levels gl ON gl.id=s.grade_level_id
     WHERE s.id = ?`,
    [id]
  );
  // tenant scope: a foreign-school student is indistinguishable from a missing one
  if (!student || (student as { school_id: number }).school_id !== SID) return fail("not_found", 404);

  // scope checks: teacher → assigned classes; parent → linked children
  if (user.role === "teacher" && user.teacher_id) {
    const allowed = get("SELECT 1 x FROM teacher_assignments WHERE teacher_id=? AND class_id=? AND school_id=?", [user.teacher_id, (student as { class_id: number }).class_id, SID]);
    if (!allowed) return fail("forbidden", 403);
  }
  if (user.role === "parent" && user.parent_id) {
    const linked = get("SELECT 1 x FROM student_parent_links WHERE parent_id=? AND student_id=? AND school_id=?", [user.parent_id, id, SID]);
    if (!linked) return fail("forbidden", 403);
  }

  const parents = all(
    `SELECT p.id, p.first_name, p.last_name, p.name_ar, p.relationship, p.phone, p.email, spl.is_primary, spl.financial_responsibility
     FROM student_parent_links spl JOIN parents p ON p.id = spl.parent_id
     WHERE spl.student_id = ? AND spl.school_id = ? ORDER BY spl.is_primary DESC`,
    [id, SID]
  );
  const attendance30 = all(
    "SELECT date, status FROM attendance_records WHERE student_id=? AND school_id=? ORDER BY date DESC LIMIT 30",
    [id, SID]
  );
  const grades = all(
    `SELECT g.id, g.score, g.max_score, g.coefficient, g.title, g.exam_date, s.name_ar subject_ar, s.name_fr subject_fr, s.name_en subject_en
     FROM grades g JOIN subjects s ON s.id=g.subject_id WHERE g.student_id=? AND g.school_id=? ORDER BY g.exam_date DESC LIMIT 50`,
    [id, SID]
  );
  const finance = get(
    `SELECT
      (SELECT COALESCE(SUM(amount),0) FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE student_id=? AND school_id=?)) invoiced,
      (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE p.student_id=? AND p.school_id=?) paid`,
    [id, SID, id, SID]
  );
  const observations = all(
    `SELECT o.id, o.date, o.category, o.note, o.visible_to_parent FROM observations o WHERE o.student_id=? AND o.school_id=? ORDER BY o.date DESC LIMIT 10`,
    [id, SID]
  );

  const payload: Record<string, unknown> = { student, parents, attendance30, grades, finance, observations };
  // medical notes: admins and the (authorized) homeroom/assigned teacher may read
  const medicalAllowed = user.role === "super_admin" || user.role === "admin" ||
    (user.role === "teacher" && !!get("SELECT 1 x FROM teacher_assignments WHERE teacher_id=? AND class_id=? AND school_id=?", [user.teacher_id, (student as { class_id: number }).class_id, SID]));
  if (!medicalAllowed) delete (student as { medical_notes?: string }).medical_notes;
  return ok(payload);
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as Record<string, unknown>;
  const current = get<{ updated_at: string; class_id: number; school_id: number }>("SELECT updated_at, class_id, school_id FROM students WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const fields = [
    "first_name", "last_name", "name_ar", "gender", "birth_date", "address", "enrollment_date",
    "grade_level_id", "class_id", "emergency_contact_name", "emergency_contact_phone", "blood_type", "status",
  ];
  const medicalAllowed = user.role === "super_admin" || user.role === "admin";
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const f of fields) {
    if (f in body && body[f] !== undefined) {
      sets.push(`${f} = ?`);
      values.push(body[f]);
    }
  }
  if (medicalAllowed && "medical_notes" in body) {
    sets.push("medical_notes = ?");
    values.push(body.medical_notes);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  if ("class_id" in body && body.class_id && Number(body.class_id) !== current.class_id) {
    const cls = get<{ capacity: number; students: number }>(
      "SELECT capacity, (SELECT COUNT(*) FROM students s2 WHERE s2.class_id = classes.id AND s2.status='active' AND s2.school_id = classes.school_id) students FROM classes WHERE id = ? AND school_id = ?",
      [body.class_id, SID]
    );
    if (cls && cls.students >= cls.capacity) return fail("class_full", 409);
    auditLog(user.id, "transfer", "student", id, { to_class: body.class_id });
  }

  run(`UPDATE students SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?)",
      [user.id, body.clientUuid, "students", "update", "applied", id]);
  }
  auditLog(user.id, "update", "student", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** Archive (soft delete) — never hard delete student history. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const current = get<{ student_no: string; school_id: number }>("SELECT student_no, school_id FROM students WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  run("UPDATE students SET status = 'archived' WHERE id = ? AND school_id = ?", [id, SID]);
  auditLog(user.id, "archive", "student", id, { student_no: current.student_no });
  return ok({ id, status: "archived" });
}
