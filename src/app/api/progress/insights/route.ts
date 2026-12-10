import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { all } from "@/lib/db";
import { refreshProgressInsights, acknowledgeInsight } from "@/lib/progress";
import { teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/progress/insights?class_id=&severity= — recompute and list the
 * active insights (drops, improvements, attendance decline, incomplete
 * homework) for the caller's scope:
 * - teacher: students of the assigned classes of the current year
 * - admin/super_admin: whole school (optionally one class)
 * - parent: own children only
 *
 * POST /api/progress/insights { action: "acknowledge", id } — acknowledge an
 * insight so it leaves the alert feed (the underlying data is untouched).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const classId = Number(p.get("class_id")) || null;
  const yearId = currentAcademicYearId(SID) ?? -1;

  let studentIds: number[] = [];
  if (user.role === "parent") {
    const mine = parentStudentIds(user);
    const ph = mine.map(() => "?").join(",");
    const own = all<{ id: number }>(
      `SELECT id FROM students WHERE id IN (${ph}) AND school_id = ?`,
      [...mine, SID]
    ).map((r) => r.id);
    // keep the deny-all sentinel: a parent with no (own-school) children
    // behaves exactly like one with no links at all
    studentIds = own.length ? own : [-1];
  } else if (user.role === "teacher") {
    const classIds = teacherClassIds(user, yearId);
    if (!classIds.length) return ok({ insights: [], scope: [] });
    const ph = classIds.map(() => "?").join(",");
    studentIds = all<{ id: number }>(
      `SELECT s.id FROM students s WHERE s.status = 'active' AND s.school_id = ? AND s.class_id IN (${ph})`,
      [SID, ...classIds]
    ).map((r) => r.id);
  } else if (user.role === "admin" || user.role === "super_admin") {
    if (classId) {
      studentIds = all<{ id: number }>(
        "SELECT s.id FROM students s WHERE s.status = 'active' AND s.class_id = ? AND s.school_id = ?",
        [classId, SID]
      ).map((r) => r.id);
    } else {
      studentIds = all<{ id: number }>(
        `SELECT s.id FROM students s JOIN classes c ON c.id = s.class_id
         WHERE s.status = 'active' AND c.academic_year_id = ? AND s.school_id = ?`,
        [yearId, SID]
      ).map((r) => r.id);
    }
  } else {
    return fail("forbidden", 403);
  }

  if (!studentIds.length) return ok({ insights: [], scope: [] });

  const insights = refreshProgressInsights(studentIds.slice(0, 400), SID); // guard recompute cost
  const severity = p.get("severity");
  const kind = p.get("kind");
  const filtered = insights.filter((i) => {
    if (severity && i.severity !== severity) return false;
    if (kind && i.kind !== kind) return false;
    return true;
  });

  return ok({
    insights: filtered,
    scope: { students: studentIds.length, classId, yearId, today: schoolToday(SID) },
    rules: {
      grade_drop: "subject average fell ≥ 2 points (/20) vs previous term",
      grade_improvement: "subject average rose ≥ 2 points (/20) vs previous term",
      below_pass_mark: "current term subject average below the school pass mark (≥ 2 grades)",
      attendance_decline: "this month's rate < 80% and ≥ 15 points below last month",
      incomplete_assignments: "≥ 3 past-due assignments not submitted",
    },
  });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role === "parent") return fail("forbidden", 403);
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as { action?: string; id?: number } | null;
  if (body?.action !== "acknowledge" || !body.id) return fail("bad_request", 400, "unknown_action");

  const done = acknowledgeInsight(Number(body.id), SID);
  if (!done) return fail("not_found", 404);
  return ok({ acknowledged: true, id: Number(body.id) });
}
