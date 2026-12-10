import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get } from "@/lib/db";
import { computeStudentProgress } from "@/lib/progress";
import { teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/progress/student?student_id= — individual student progress
 * dashboard data: subject averages (current vs previous term), grade
 * timeline, attendance statistics, homework completion, and rule-based
 * insights with their evidence.
 *
 * Access: admin (any), teacher (students of assigned classes only),
 * parent (own children only — enforced server-side, never in the UI only).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);

  const studentId = Number(req.nextUrl.searchParams.get("student_id"));
  if (!studentId) return fail("bad_request", 400, "missing_student");

  const student = get<{ id: number; class_id: number | null; status: string; school_id: number }>(
    "SELECT id, class_id, status, school_id FROM students WHERE id = ?",
    [studentId]
  );
  // tenant scope: a foreign-school student is indistinguishable from a missing one
  if (!student || student.school_id !== SID) return fail("not_found", 404);

  if (user.role === "teacher") {
    const ids = teacherClassIds(user);
    if (!ids.includes(student.class_id ?? -1)) return fail("forbidden", 403);
  } else if (user.role === "parent") {
    const ids = parentStudentIds(user);
    if (!ids.includes(studentId)) return fail("forbidden", 403);
  } else if (user.role !== "admin" && user.role !== "super_admin") {
    return fail("forbidden", 403);
  }

  const progress = computeStudentProgress(studentId, SID);
  if (!progress) return fail("not_found", 404);
  return ok(progress);
}
