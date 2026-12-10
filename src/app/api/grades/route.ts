import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import type { AuthUser } from "@/lib/auth";

/** Grades — bulk grade entry for one class + subject (+ term), with offline-safe
 *  idempotent POST. Teachers act only on their assigned classes (class scope). */

function classAllowed(user: AuthUser, classId: number): boolean {
  if (user.role === "super_admin" || user.role === "admin") return true;
  return teacherClassIds(user).includes(classId);
}

/** GET /api/grades?class_id=&subject_id=&term_id=
 *  → students of the class + existing grades for subject(+term) + categories. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "grades.read");
  if (denied) return denied;

  const p = req.nextUrl.searchParams;
  const classId = Number(p.get("class_id")) || 0;
  const subjectId = Number(p.get("subject_id")) || 0;
  const termId = Number(p.get("term_id")) || null;
  if (!classId || !subjectId) return fail("bad_request", 400, "class_and_subject_required");

  const cls = get<{ id: number; name: string }>("SELECT id, name FROM classes WHERE id = ?", [classId]);
  const subject = get<{ id: number; name_ar: string; name_en: string; name_fr: string }>(
    "SELECT id, name_ar, name_en, name_fr FROM subjects WHERE id = ?",
    [subjectId]
  );
  if (!cls || !subject) return fail("not_found", 404);
  if (!classAllowed(user, classId)) return fail("forbidden", 403);

  const students = all<{ id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null }>(
    `SELECT id, student_no, first_name, last_name, name_ar FROM students
     WHERE class_id = ? AND status = 'active' ORDER BY last_name, first_name`,
    [classId]
  );

  const grades = all<{
    id: number;
    student_id: number;
    title: string;
    score: number;
    max_score: number;
    coefficient: number;
    exam_date: string;
    category_id: number | null;
    term_id: number | null;
  }>(
    `SELECT id, student_id, title, score, max_score, coefficient, exam_date, category_id, term_id
     FROM grades
     WHERE class_id = ? AND subject_id = ? ${termId ? "AND term_id = ?" : ""}
     ORDER BY exam_date DESC, id DESC`,
    termId ? [classId, subjectId, termId] : [classId, subjectId]
  );

  const categories = all<{ id: number; code: string; name_ar: string; name_en: string; name_fr: string }>(
    "SELECT id, code, name_ar, name_en, name_fr FROM grade_categories ORDER BY id"
  );

  return ok({ class: cls, subject, term_id: termId, students, grades, categories });
}

interface GradeEntry {
  student_id: number;
  score: number | null | undefined;
  id?: number;
}

interface GradeBody {
  class_id: number;
  subject_id: number;
  term_id?: number | null;
  category_id?: number | null;
  title: string;
  coefficient?: number;
  max_score?: number;
  exam_date: string;
  entries: GradeEntry[];
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/grades — bulk upsert of ONE assessment across the class.
 *  score === null ⇒ delete that student's grade for the assessment. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "grades.write");
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as GradeBody | null;
  if (!body || !body.class_id || !body.subject_id || !body.title?.trim() || !body.exam_date || !Array.isArray(body.entries)) {
    return fail("bad_request", 400, "missing_fields");
  }

  const classId = Number(body.class_id);
  const subjectId = Number(body.subject_id);
  const termId = body.term_id ? Number(body.term_id) : null;
  const categoryId = body.category_id ? Number(body.category_id) : null;
  const title = body.title.trim().slice(0, 200);
  const coefficient = body.coefficient === undefined || body.coefficient === null ? 1 : Number(body.coefficient);
  const maxScore = body.max_score === undefined || body.max_score === null ? 20 : Number(body.max_score);
  if (!(coefficient >= 0)) return fail("bad_request", 400, "invalid_coefficient");
  if (!(maxScore > 0)) return fail("bad_request", 400, "invalid_max_score");

  const cls = get<{ id: number }>("SELECT id FROM classes WHERE id = ?", [classId]);
  const subject = get<{ id: number }>("SELECT id FROM subjects WHERE id = ?", [subjectId]);
  if (!cls || !subject) return fail("not_found", 404);
  if (!classAllowed(user, classId)) return fail("forbidden", 403);

  const roster = new Set(
    all<{ id: number }>("SELECT id FROM students WHERE class_id = ? AND status = 'active'", [classId]).map((r) => r.id)
  );

  // validate every entry (0..maxScore) before touching the DB
  for (const e of body.entries) {
    if (!e || !roster.has(Number(e.student_id))) return fail("bad_request", 400, "student_not_in_class");
    if (e.score !== null && e.score !== undefined) {
      const s = Number(e.score);
      if (!Number.isFinite(s) || s < 0 || s > maxScore) return fail("bad_request", 400, "score_out_of_range");
    }
  }

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const result = tx(() => {
    let upserted = 0;
    let deleted = 0;
    for (const e of body.entries) {
      const score = e.score === null || e.score === undefined ? null : Number(e.score);
      // resolve existing rows: by id (when editing) or by natural key
      let rows: { id: number }[] = [];
      if (e.id) {
        const g = get<{ id: number; student_id: number; class_id: number }>(
          "SELECT id, student_id, class_id FROM grades WHERE id = ?",
          [e.id]
        );
        if (g && g.student_id === Number(e.student_id) && g.class_id === classId) rows = [g];
      }
      if (!rows.length) {
        rows = all<{ id: number }>(
          `SELECT id FROM grades
           WHERE student_id = ? AND subject_id = ? AND class_id = ? AND COALESCE(term_id, 0) = ? AND title = ? AND exam_date = ?`,
          [e.student_id, subjectId, classId, termId ?? 0, title, body.exam_date]
        );
      }

      if (score === null) {
        for (const r of rows) run("DELETE FROM grades WHERE id = ?", [r.id]);
        deleted += rows.length;
      } else if (rows.length) {
        for (const r of rows) {
          run(
            `UPDATE grades SET title = ?, category_id = ?, score = ?, max_score = ?, coefficient = ?, exam_date = ?, graded_by = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [title, categoryId, score, maxScore, coefficient, body.exam_date, user.id, r.id]
          );
        }
        upserted += rows.length;
      } else {
        run(
          `INSERT INTO grades (student_id, subject_id, class_id, term_id, category_id, title, score, max_score, coefficient, exam_date, graded_by, is_demo)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [e.student_id, subjectId, classId, termId, categoryId, title, score, maxScore, coefficient, body.exam_date, user.id, user.is_demo ? 1 : 0]
        );
        upserted++;
      }
    }
    return { upserted, deleted, class_id: classId, subject_id: subjectId, term_id: termId };
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "grades", "create", "applied", classId]
    );
  }
  // audit: count only — never individual scores
  auditLog(user.id, "create", "grades", classId, { class_id: classId, subject_id: subjectId, count: result.upserted + result.deleted });
  return ok(result, 201);
}
