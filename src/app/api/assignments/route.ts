import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";
import { DELETE as deleteById, PATCH as patchById } from "./[id]/route";

/** Homework & assignments.
 *  - GET is read-only and also serves parents (children's classes) — no
 *    permission guard, scoping is role-aware instead.
 *  - POST creates homework (teachers must be assigned to class+subject).
 *  - PATCH and DELETE derive the assignment id from query (?id=) or request
 *    body and delegate to [id]/route.ts. */

async function resolveId(req: NextRequest): Promise<string> {
  const fromQuery = req.nextUrl.searchParams.get("id");
  if (fromQuery) return String(fromQuery);

  try {
    const data = (await req.clone().json()) as { id?: string | number };
    if (data?.id !== undefined && data?.id !== null) return String(data.id);
  } catch {
    // Body is not JSON or empty
  }

  return "";
}

export async function PATCH(req: NextRequest) {
  const id = await resolveId(req);
  return patchById(req, {
    params: Promise.resolve({ id }),
  });
}

export async function DELETE(req: NextRequest) {
  const id = await resolveId(req);
  return deleteById(req, {
    params: Promise.resolve({ id }),
  });
}

function isDate(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** GET /api/assignments?class_id=&teacher_id=&status=&upcoming= */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const p = req.nextUrl.searchParams;
  const SID = schoolIdOf(user);
  const classId = Number(p.get("class_id")) || null;
  const teacherId = Number(p.get("teacher_id")) || null;
  const status = p.get("status") ?? "active";
  const upcoming = p.get("upcoming") === "1";
  const today = schoolToday(SID);

  const where: string[] = ["a.school_id = ?"];
  const params: unknown[] = [SID];
  if (classId) {
    where.push("a.class_id = ?");
    params.push(classId);
  }
  if (teacherId) {
    where.push("a.teacher_id = ?");
    params.push(teacherId);
  }
  if (status !== "all") {
    where.push("a.status = ?");
    params.push(status);
  }
  if (upcoming) {
    where.push("a.due_date >= ?");
    params.push(today);
  }

  // role scoping
  if (user.role === "teacher" && user.teacher_id) {
    const ids = teacherClassIds(user, currentAcademicYearId(SID));
    where.push(ids.length ? `(a.teacher_id = ? OR a.class_id IN (${ids.join(",")}))` : "a.teacher_id = ?");
    params.push(user.teacher_id);
  } else if (user.role === "parent" && user.parent_id) {
    const childClassIds = all<{ class_id: number }>(
      `SELECT DISTINCT s.class_id FROM student_parent_links spl
       JOIN students s ON s.id = spl.student_id
       WHERE spl.parent_id = ? AND s.status = 'active' AND s.class_id IS NOT NULL AND s.school_id = ?`,
      [user.parent_id, SID]
    ).map((r) => r.class_id);
    where.push(childClassIds.length ? `a.class_id IN (${childClassIds.join(",")})` : "1=0");
    where.push("a.status = 'active'");
  } else if (user.role !== "super_admin" && user.role !== "admin") {
    return fail("forbidden", 403);
  }

  const rows = all<{
    id: number;
    title: string;
    description: string | null;
    class_id: number;
    class_name: string;
    subject_id: number;
    subject_ar: string;
    subject_en: string;
    subject_fr: string;
    teacher_id: number;
    teacher_name: string;
    assigned_date: string;
    due_date: string;
    status: string;
    term_id: number | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT a.id, a.title, a.description, a.class_id, c.name class_name,
       a.subject_id, s.name_ar subject_ar, s.name_en subject_en, s.name_fr subject_fr,
       a.teacher_id, t.first_name || ' ' || t.last_name teacher_name,
       a.assigned_date, a.due_date, a.status, a.term_id, a.created_at, a.updated_at
     FROM assignments a
     JOIN classes c ON c.id = a.class_id
     JOIN subjects s ON s.id = a.subject_id
     JOIN teachers t ON t.id = a.teacher_id
     WHERE ${where.join(" AND ")}
     ORDER BY a.due_date DESC, a.id DESC`,
    params
  );

  // class→subject pairs the current teacher is assigned to (for the create form)
  let taught: { class_id: number; subject_id: number }[] = [];
  if (user.role === "teacher" && user.teacher_id) {
    taught = all<{ class_id: number; subject_id: number }>(
      "SELECT class_id, subject_id FROM teacher_assignments WHERE teacher_id = ? AND academic_year_id = ? AND school_id = ?",
      [user.teacher_id, currentAcademicYearId(SID) ?? -1, SID]
    );
  }

  return ok({ rows, taught });
}

interface AssignmentInput {
  class_id: number;
  subject_id: number;
  title: string;
  description?: string;
  assigned_date: string;
  due_date: string;
  term_id?: number | null;
  teacher_id?: number;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/assignments — create homework. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "homework.write");
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as AssignmentInput | null;
  const SID = schoolIdOf(user);
  if (
    !body ||
    !body.class_id ||
    !body.subject_id ||
    !body.title?.trim() ||
    !isDate(body.assigned_date) ||
    !isDate(body.due_date)
  ) {
    return fail("bad_request", 400, "missing_fields");
  }

  const cls = get<{ id: number; homeroom_teacher_id: number | null }>(
    "SELECT id, homeroom_teacher_id FROM classes WHERE id = ? AND archived = 0 AND school_id = ?",
    [body.class_id, SID]
  );
  const subject = get<{ id: number }>("SELECT id FROM subjects WHERE id = ? AND school_id = ?", [body.subject_id, SID]);
  if (!cls || !subject) return fail("not_found", 404);

  let teacherId: number | null = null;
  if (user.role === "teacher" && user.teacher_id) {
    // must teach that subject in that class
    const assigned = get<{ x: number }>(
      "SELECT 1 x FROM teacher_assignments WHERE teacher_id = ? AND class_id = ? AND subject_id = ? AND school_id = ?",
      [user.teacher_id, body.class_id, body.subject_id, SID]
    );
    if (!assigned) return fail("forbidden", 403);
    teacherId = user.teacher_id;
  } else {
    teacherId = body.teacher_id ?? cls.homeroom_teacher_id ?? null;
    if (!teacherId) return fail("bad_request", 400, "teacher_required");
  }

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const id = tx(() => {
    run(
      `INSERT INTO assignments (class_id, subject_id, teacher_id, title, description, assigned_date, due_date, status, term_id, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,'active',?,?,?)`,
      [
        body.class_id,
        body.subject_id,
        teacherId,
        body.title.trim().slice(0, 200),
        body.description?.toString().slice(0, 2000) || null,
        body.assigned_date,
        body.due_date,
        body.term_id ? Number(body.term_id) : null,
        user.is_demo ? 1 : 0,
        SID,
      ]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "assignments", "create", "applied", id]
    );
  }
  auditLog(user.id, "create", "assignment", id, { class_id: body.class_id, subject_id: body.subject_id, due_date: body.due_date });
  return ok({ id }, 201);
}