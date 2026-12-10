import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/** GET /api/attendance/overview?month=YYYY-MM&class_id= — institution-level attendance statistics. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "attendance.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const month = p.get("month") || new Date().toISOString().slice(0, 7);
  const classId = Number(p.get("class_id")) || null;

  const classFilter = classId ? "AND c.id = " + classId : "";
  const schoolScope = "AND ar.school_id = ?";

  const days = all<{ date: string; class_name: string; present: number; absent: number; late: number; excused: number; total: number }>(
    `SELECT ar.date, c.name class_name,
      SUM(CASE WHEN ar.status='present' THEN 1 ELSE 0 END) present,
      SUM(CASE WHEN ar.status='absent' THEN 1 ELSE 0 END) absent,
      SUM(CASE WHEN ar.status='late' THEN 1 ELSE 0 END) late,
      SUM(CASE WHEN ar.status='excused' THEN 1 ELSE 0 END) excused,
      COUNT(*) total
     FROM attendance_records ar JOIN classes c ON c.id = ar.class_id
     WHERE strftime('%Y-%m', ar.date) = ? ${classFilter} ${schoolScope}
     GROUP BY ar.date, c.id ORDER BY ar.date DESC, c.name`,
    [month, SID]
  );

  const totals = get<{ present: number; absent: number; late: number; excused: number; total: number }>(
    `SELECT
      SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
      SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
      SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
      SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused,
      COUNT(*) total
     FROM attendance_records WHERE strftime('%Y-%m', date) = ? AND school_id = ?`,
    [month, SID]
  ) ?? { present: 0, absent: 0, late: 0, excused: 0, total: 0 };

  const absentees = all<{ student_id: number; full_name: string; class_name: string; absences: number; last_date: string }>(
    `SELECT s.id student_id, s.first_name || ' ' || s.last_name full_name, c.name class_name,
      COUNT(*) absences, MAX(ar.date) last_date
     FROM attendance_records ar
     JOIN students s ON s.id = ar.student_id
     JOIN classes c ON c.id = ar.class_id
     WHERE ar.status = 'absent' AND strftime('%Y-%m', ar.date) = ? ${classFilter} ${schoolScope}
     GROUP BY s.id HAVING COUNT(*) >= 2 ORDER BY COUNT(*) DESC LIMIT 50`,
    [month, SID]
  );

  return ok({
    days,
    absentees,
    totals: {
      present: totals.present ?? 0,
      absent: totals.absent ?? 0,
      late: totals.late ?? 0,
      excused: totals.excused ?? 0,
      rate: totals.total ? Math.round(((totals.present ?? 0) * 1000) / totals.total) / 10 : 0,
    },
  });
}
