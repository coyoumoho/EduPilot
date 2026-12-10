import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { loadConstraints, saveConstraints, DEFAULT_CONFIG, type SchedulerConfig } from "@/lib/scheduler";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/timetable/constraints?year_id= — the saved generator configuration
 * (school hours, breaks, limits, teacher busy slots, weekly subject hours)
 * plus reference data (classes, subjects, teacher assignments) for the editor.
 * Perm: timetable.manage.
 *
 * POST /api/timetable/constraints { year_id, config } — save the configuration.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const yearId = Number(req.nextUrl.searchParams.get("year_id")) || currentAcademicYearId(SID) || -1;
  const cfg = loadConstraints(yearId) ?? DEFAULT_CONFIG;

  const classes = all<{ id: number; name: string; room: string | null; capacity: number }>(
    "SELECT id, name, room, capacity FROM classes WHERE academic_year_id = ? AND archived = 0 AND school_id = ? ORDER BY name",
    [yearId, SID]
  );
  const subjects = all<{ id: number; name_en: string; name_fr: string; name_ar: string }>(
    "SELECT id, name_en, name_fr, name_ar FROM subjects WHERE school_id = ? ORDER BY id",
    [SID]
  );
  const teachers = all<{ id: number; first_name: string; last_name: string }>(
    "SELECT id, first_name, last_name FROM teachers WHERE archived = 0 AND school_id = ? ORDER BY last_name",
    [SID]
  );
  const assignments = all<{ class_id: number; subject_id: number; teacher_id: number }>(
    "SELECT class_id, subject_id, teacher_id FROM teacher_assignments WHERE academic_year_id = ? AND school_id = ?",
    [yearId, SID]
  );

  return ok({ config: cfg, classes, subjects, teachers, assignments, yearId });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as { year_id?: number; config?: SchedulerConfig } | null;
  const yearId = Number(body?.year_id) || currentAcademicYearId(SID) || -1;
  if (!body?.config) return fail("bad_request", 400, "missing_config");
  if (!get<{ id: number }>("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [yearId, SID])) return fail("not_found", 404);

  saveConstraints(yearId, body.config, user.id, user.is_demo ? 1 : 0);
  auditLog(user.id, "update", "timetable_constraints", yearId, {
    days: body.config.days,
    periodMinutes: body.config.periodMinutes,
    subjectHours: (body.config.subjectHours ?? []).length,
    teacherBusy: (body.config.teacherBusy ?? []).length,
  });
  return ok({ saved: true, yearId });
}
