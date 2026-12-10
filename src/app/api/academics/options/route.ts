import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/** Dropdown options shared across portals. */
export async function GET() {
  const user = await auth();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  const SID = schoolIdOf(user);
  const yearId = currentAcademicYearId(SID) ?? -1;

  let classes = all<{ id: number; name: string; level_name: string }>(
    "SELECT c.id, c.name, gl.name level_name FROM classes c JOIN grade_levels gl ON gl.id=c.grade_level_id WHERE c.academic_year_id=? AND c.archived=0 AND c.school_id = ? ORDER BY gl.level_order, c.name",
    [yearId, SID]
  );
  // teachers see only their assigned classes
  if (user.role === "teacher" && user.teacher_id) {
    classes = all<{ id: number; name: string; level_name: string }>(
      `SELECT DISTINCT c.id, c.name, gl.name level_name
       FROM teacher_assignments ta JOIN classes c ON c.id=ta.class_id JOIN grade_levels gl ON gl.id=c.grade_level_id
       WHERE ta.teacher_id=? AND ta.academic_year_id=? AND ta.school_id = ? ORDER BY gl.level_order, c.name`,
      [user.teacher_id, yearId, SID]
    );
  }

  const subjects = all<{ id: number; code: string; name: string }>(
    "SELECT id, code, name_ar name FROM subjects WHERE school_id = ? ORDER BY name_ar",
    [SID]
  );
  const years = all<{ id: number; name: string }>("SELECT id, name FROM academic_years WHERE school_id = ? ORDER BY start_date DESC", [SID]);
  const levels = all<{ id: number; name: string }>("SELECT id, name FROM grade_levels WHERE school_id = ? ORDER BY level_order", [SID]);
  const terms = all<{ id: number; name: string; academic_year_id: number }>(
    "SELECT id, name, academic_year_id FROM terms WHERE school_id = ? ORDER BY id",
    [SID]
  );
  const teachers = user.role === "parent"
    ? []
    : all<{ id: number; name: string }>("SELECT id, first_name || ' ' || last_name name FROM teachers WHERE archived=0 AND school_id = ? ORDER BY last_name", [SID]);

  return NextResponse.json({ ok: true, data: { years, classes, subjects, levels, terms, teachers, currentYear: yearId } });
}
