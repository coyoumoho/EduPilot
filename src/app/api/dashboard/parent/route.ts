import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, parentStudentIds } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { schoolToday, currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/dashboard/parent?child=<student_id>
 * Parent portal home aggregate. STRICT scope: the child must be linked to the
 * authenticated parent via student_parent_links (parentStudentIds); the ?child
 * parameter is validated against that set and falls back to the first linked child.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "parent" || !user.parent_id) return fail("forbidden", 403);
  const SID = schoolIdOf(user);

  // language-aware subject name column (matches LangProvider's cookie fallback)
  const cookieLang = req.cookies.get("edupilot_lang")?.value;
  const lang = cookieLang === "fr" || cookieLang === "en" ? cookieLang : "ar";
  const subjCol = lang === "fr" ? "name_fr" : lang === "en" ? "name_en" : "name_ar";

  const ids = parentStudentIds(user); // [-1] when the parent has no children
  const idList = ids.join(",");

  const children = all<{ id: number; student_no: string; class_id: number | null; full_name: string; class_name: string | null; level_name: string | null }>(
    `SELECT s.id, s.student_no, s.class_id, s.first_name || ' ' || s.last_name full_name, c.name class_name, gl.name level_name
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
     WHERE s.id IN (${idList}) AND s.status = 'active'
     ORDER BY s.first_name`
  );
  if (!children.length) {
    return ok({
      child: null,
      today_sessions: [],
      attendance_month: { present: 0, absent: 0, late: 0, excused: 0, rate: 0 },
      recent_grades: [],
      homework_due: [],
      finance: { outstanding: 0, payments: [] },
      announcements: [],
      observations: [],
    });
  }

  const p = req.nextUrl.searchParams;
  const requested = Number(p.get("child")) || 0;
  const child = children.find((c) => c.id === requested) ?? children[0];
  const childId = child.id;
  const classId = child.class_id ?? -1;

  const today = schoolToday(SID);
  const month = today.slice(0, 7);
  // schema: day_of_week 1=Monday..6=Saturday, 0=Sunday (JS getDay uses the same codes)
  const dayOfWeek = new Date(`${today}T12:00:00Z`).getUTCDay();
  const yearId = currentAcademicYearId(SID) ?? -1;

  // ---- today's timetable for the child's class ----
  const todaySessions = all(
    `SELECT ts.id, ts.start_time, ts.end_time, ts.room, s.${subjCol} subject_name,
       t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.class_id = ? AND ts.academic_year_id = ? AND ts.day_of_week = ?
     ORDER BY ts.start_time`,
    [classId, yearId, dayOfWeek]
  );

  // ---- attendance summary for the current month ----
  const att = get<{ present: number; absent: number; late: number; excused: number }>(
    `SELECT
       SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
       SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
       SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
       SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused
     FROM attendance_records
     WHERE student_id = ? AND date LIKE ?`,
    [childId, `${month}%`]
  ) ?? { present: 0, absent: 0, late: 0, excused: 0 };
  const attMonth = {
    present: att.present ?? 0,
    absent: att.absent ?? 0,
    late: att.late ?? 0,
    excused: att.excused ?? 0,
  };
  const attTotal = attMonth.present + attMonth.absent + attMonth.late + attMonth.excused;
  const attendanceMonth = { ...attMonth, month, rate: attTotal > 0 ? Math.round(((attMonth.present + attMonth.late) / attTotal) * 1000) / 10 : 0 };

  // ---- recent grades (last 8, newest first) ----
  const recentGrades = all(
    `SELECT g.id, g.title, g.score, g.max_score, g.coefficient, g.exam_date,
       gc.code category_code, s.${subjCol} subject_name
     FROM grades g
     JOIN subjects s ON s.id = g.subject_id
     LEFT JOIN grade_categories gc ON gc.id = g.category_id
     WHERE g.student_id = ?
     ORDER BY g.exam_date DESC, g.id DESC LIMIT 8`,
    [childId]
  );

  // ---- homework due (class assignments due today or later) ----
  const homeworkDue = all(
    `SELECT a.id, a.title, a.description, a.due_date, a.assigned_date, s.${subjCol} subject_name
     FROM assignments a
     JOIN subjects s ON s.id = a.subject_id
     WHERE a.class_id = ? AND a.status = 'active' AND a.due_date >= ?
     ORDER BY a.due_date ASC LIMIT 5`,
    [classId, today]
  );

  // ---- finance: outstanding balance + recent payments ----
  const outstanding = (get<{ v: number }>(
    `SELECT COALESCE(SUM(x.total - x.paid), 0) v FROM (
       SELECT i.id,
         (SELECT COALESCE(SUM(amount), 0) FROM invoice_items WHERE invoice_id = i.id) total,
         (SELECT COALESCE(SUM(amount), 0) FROM payment_allocations WHERE invoice_id = i.id) paid
       FROM invoices i
       WHERE i.student_id = ? AND i.status IN ('unpaid', 'partial')
     ) x`,
    [childId]
  )?.v ?? 0) as number;
  const recentPayments = all<{ id: number; receipt_no: string; amount: number; method: string; payment_date: string }>(
    "SELECT id, receipt_no, amount, method, payment_date FROM payments WHERE student_id = ? ORDER BY payment_date DESC, id DESC LIMIT 5",
    [childId]
  );

  // ---- announcements visible to this parent (child class included, own school only) ----
  const announcements = all(
    `SELECT a.id, a.title, a.body, a.priority, a.audience, a.publish_date, a.expiry_date,
       u.full_name author_name, c.name class_name
     FROM announcements a
     LEFT JOIN users u ON u.id = a.author_id
     LEFT JOIN classes c ON c.id = a.class_id
     WHERE a.school_id = ?
       AND (a.audience IN ('all', 'parents') OR (a.audience = 'class' AND a.class_id = ?))
       AND a.publish_date <= ? AND (a.expiry_date IS NULL OR a.expiry_date >= ?)
     ORDER BY a.publish_date DESC, a.id DESC LIMIT 5`,
    [SID, classId, today, today]
  );

  // ---- observations explicitly shared with parents ----
  const observations = all(
    `SELECT o.id, o.date, o.category, o.note, s.${subjCol} subject_name,
       t.first_name || ' ' || t.last_name teacher_name
     FROM observations o
     LEFT JOIN subjects s ON s.id = o.subject_id
     JOIN teachers t ON t.id = o.teacher_id
     WHERE o.student_id = ? AND o.visible_to_parent = 1
     ORDER BY o.date DESC, o.id DESC LIMIT 5`,
    [childId]
  );

  return ok({
    child,
    today: today,
    today_sessions: todaySessions,
    attendance_month: attendanceMonth,
    recent_grades: recentGrades,
    homework_due: homeworkDue,
    finance: { outstanding, payments: recentPayments },
    announcements,
    observations,
  });
}
