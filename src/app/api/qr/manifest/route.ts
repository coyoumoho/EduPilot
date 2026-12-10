import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/qr/manifest?class_id= — offline roster for the QR attendance scanner.
 * Returns, per student of the class, ONLY: student id, name, class, and the
 * token HASH (not the raw token). The scanner caches this list in localStorage
 * and can validate scanned cards while offline: it hashes the scanned token
 * locally and matches the hash against the cached manifest. Hashes cannot be
 * reversed into tokens, so the manifest discloses nothing forgeable.
 * Roles: teacher (own classes), admin.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);
  const p = req.nextUrl.searchParams;
  const classId = Number(p.get("class_id")) || 0;
  const yearId = Number(p.get("year_id")) || currentAcademicYearId(SID) || -1;
  if (!classId) return fail("bad_request", 400, "missing_class");

  if (user.role === "teacher") {
    const ids = teacherClassIds(user, yearId);
    if (!ids.includes(classId)) return fail("forbidden", 403);
  } else if (user.role !== "admin" && user.role !== "super_admin") {
    return fail("forbidden", 403);
  }

  const rows = all<{
    student_id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    photo_url: string | null;
    class_id: number;
    class_name: string | null;
    token_hash: string | null;
    qr_status: string | null;
  }>(
    `SELECT s.id student_id, s.student_no, s.first_name, s.last_name, s.name_ar, s.photo_url,
       c.id class_id, c.name class_name,
       q.token_hash, q.status qr_status
     FROM students s
     JOIN classes c ON c.id = s.class_id
     LEFT JOIN student_qr_codes q ON q.student_id = s.id AND q.status = 'active'
     WHERE s.class_id = ? AND s.status = 'active' AND s.school_id = ?
     ORDER BY s.last_name, s.first_name`,
    [classId, SID]
  );

  const klass = get<{ id: number; name: string }>("SELECT id, name FROM classes WHERE id = ? AND school_id = ?", [classId, SID]);
  if (!klass) return fail("not_found", 404);

  return ok({
    class_id: classId,
    class_name: klass.name,
    generated_at: new Date().toISOString(),
    today: schoolToday(SID),
    roster: rows,
  });
}
