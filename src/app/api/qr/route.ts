import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { issueQr, revokeQr } from "@/lib/qr";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/qr?class_id= — students of a class with their QR credential state.
 * Teachers see their assigned classes only; the raw token is NEVER returned here
 * (only a 4-char preview). Roles: admin (all), teacher (own classes).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "admin" && user.role !== "super_admin" && user.role !== "teacher") {
    return fail("forbidden", 403);
  }
  const SID = schoolIdOf(user);
  const p = req.nextUrl.searchParams;
  const classId = Number(p.get("class_id")) || 0;
  const yearId = Number(p.get("year_id")) || currentAcademicYearId(SID) || -1;

  let scopeSql = "";
  const params: unknown[] = [yearId];
  if (user.role === "teacher") {
    const ids = teacherClassIds(user, yearId);
    if (!ids.length) return ok({ rows: [] });
    if (classId && !ids.includes(classId)) return fail("forbidden", 403);
    scopeSql = `AND s.class_id IN (${ids.join(",")})`;
  }
  if (classId) {
    scopeSql += " AND s.class_id = ?";
    params.push(classId);
  }

  const rows = all<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    photo_url: string | null;
    class_name: string | null;
    qr_status: string | null;
    token_preview: string | null;
    issued_at: string | null;
    revoked_at: string | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.photo_url, c.name class_name,
       q.status qr_status, q.token_preview, q.issued_at, q.revoked_at
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN student_qr_codes q ON q.student_id = s.id AND q.status = 'active'
     WHERE s.status = 'active' AND s.school_id = ? AND c.academic_year_id = ? ${scopeSql}
     ORDER BY s.last_name, s.first_name`,
    [SID, ...params]
  );
  return ok({ rows, today: schoolToday(SID) });
}

/**
 * POST /api/qr — { action: "issue"|"revoke"|"rotate", student_id }.
 * action issue == rotate (existing credential is revoked, a new token is minted).
 * Returns the raw token exactly once, at issue time, for printing on the card.
 * Perm: students.write (administration only).
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as
    | { action?: string; student_id?: number; clientUuid?: string }
    | null;
  const studentId = Number(body?.student_id);
  const action = body?.action ?? "issue";
  if (!studentId) return fail("bad_request", 400, "missing_student");

  const student = get<{ id: number; is_demo: number; status: string }>(
    "SELECT id, is_demo, status FROM students WHERE id = ? AND school_id = ?",
    [studentId, SID]
  );
  if (!student) return fail("not_found", 404);
  if (student.status !== "active") return fail("bad_request", 400, "student_inactive");

  if (action === "revoke") {
    const done = revokeQr(studentId);
    return ok({ revoked: done });
  }
  if (action === "issue" || action === "rotate") {
    const { token, preview } = issueQr(studentId, user.id, student.is_demo || (user.is_demo ? 1 : 0));
    return ok({ token, preview, studentId, hint: "print-once" });
  }
  return fail("bad_request", 400, "unknown_action");
}
