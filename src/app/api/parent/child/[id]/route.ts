import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, parentStudentIds } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { schoolToday, currentAcademicYearId } from "@/lib/settings";

/**
 * GET /api/parent/child/[id] — full child data for the parent portal.
 * STRICTLY scoped: the student id must be linked to the authenticated parent
 * via student_parent_links (parentStudentIds). The profile deliberately exposes
 * NO medical_notes and NO emergency contacts — those stay admin/teacher-only.
 */

interface GradeRow {
  id: number;
  subject_id: number;
  subject_name: string;
  subject_coef: number;
  title: string | null;
  score: number;
  max_score: number;
  coefficient: number;
  category_code: string | null;
  exam_date: string;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "parent" || !user.parent_id) return fail("forbidden", 403);

  const id = Number((await ctx.params).id) || 0;
  const ids = parentStudentIds(user);
  if (!ids.includes(id)) return fail("forbidden", 403); // not one of this parent's children

  const cookieLang = req.cookies.get("edupilot_lang")?.value;
  const lang = cookieLang === "fr" || cookieLang === "en" ? cookieLang : "ar";
  const subjCol = lang === "fr" ? "name_fr" : lang === "en" ? "name_en" : "name_ar";

  const student = get<{
    id: number;
    full_name: string;
    student_no: string;
    class_id: number | null;
    class_name: string | null;
    level_name: string | null;
    birth_date: string | null;
    gender: string;
  }>(
    `SELECT s.id, s.first_name || ' ' || s.last_name full_name, s.student_no, s.class_id, s.birth_date, s.gender,
       c.name class_name, gl.name level_name
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
     WHERE s.id = ? AND s.status = 'active'`,
    [id]
  );
  if (!student) return fail("not_found", 404);

  const classId = student.class_id ?? -1;
  const today = schoolToday();
  const month = today.slice(0, 7);
  const yearId = currentAcademicYearId() ?? -1;

  // ---- attendance: current-month summary + last 60 records ----
  const att = get<{ present: number; absent: number; late: number; excused: number }>(
    `SELECT
       SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
       SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent,
       SUM(CASE WHEN status='late' THEN 1 ELSE 0 END) late,
       SUM(CASE WHEN status='excused' THEN 1 ELSE 0 END) excused
     FROM attendance_records
     WHERE student_id = ? AND date LIKE ?`,
    [id, `${month}%`]
  ) ?? { present: 0, absent: 0, late: 0, excused: 0 };
  const attMonth = {
    present: att.present ?? 0,
    absent: att.absent ?? 0,
    late: att.late ?? 0,
    excused: att.excused ?? 0,
    month,
  };
  const attTotal = attMonth.present + attMonth.absent + attMonth.late + attMonth.excused;
  const attendance = {
    month: { ...attMonth, rate: attTotal > 0 ? Math.round(((attMonth.present + attMonth.late) / attTotal) * 1000) / 10 : 0 },
    history: all<{ id: number; date: string; status: string; reason: string | null }>(
      "SELECT id, date, status, reason FROM attendance_records WHERE student_id = ? ORDER BY date DESC, id DESC LIMIT 60",
      [id]
    ),
  };

  // ---- grades grouped by subject with weighted averages ----
  const gradeRows = all<GradeRow>(
    `SELECT g.id, g.subject_id, s.${subjCol} subject_name, s.coefficient subject_coef,
       g.title, g.score, g.max_score, g.coefficient, gc.code category_code, g.exam_date
     FROM grades g
     JOIN subjects s ON s.id = g.subject_id
     LEFT JOIN grade_categories gc ON gc.id = g.category_id
     WHERE g.student_id = ?
     ORDER BY g.exam_date ASC, g.id ASC`,
    [id]
  );
  const bySubject = new Map<
    number,
    { subject_id: number; subject_name: string; coefficient: number; grades: GradeRow[]; weighted: number; coefSum: number }
  >();
  for (const g of gradeRows) {
    const cur =
      bySubject.get(g.subject_id) ?? {
        subject_id: g.subject_id, subject_name: g.subject_name, coefficient: g.subject_coef,
        grades: [], weighted: 0, coefSum: 0,
      };
    // subject average = Σ(score/max×20×coef) / Σcoef — null coefficients are skipped
    if (g.coefficient !== null && g.coefficient !== undefined && g.max_score > 0) {
      cur.weighted += (g.score / g.max_score) * 20 * g.coefficient;
      cur.coefSum += g.coefficient;
    }
    cur.grades.push(g);
    bySubject.set(g.subject_id, cur);
  }
  const subjects = [...bySubject.values()].map((s) => ({
    subject_id: s.subject_id,
    subject_name: s.subject_name,
    coefficient: s.coefficient,
    average: s.coefSum > 0 ? Math.round((s.weighted / s.coefSum) * 100) / 100 : null,
    grades: s.grades,
  }));
  // term average = Σ(subjectAvg × subject coefficient) / Σ(subject coefficients)
  const termAvgCoef = subjects.reduce((acc, s) => (s.average !== null ? acc + s.coefficient : acc), 0);
  const termAvgWeighted = subjects.reduce((acc, s) => (s.average !== null ? acc + s.average * s.coefficient : acc), 0);
  const grades = {
    subjects,
    term_average: termAvgCoef > 0 ? Math.round((termAvgWeighted / termAvgCoef) * 100) / 100 : null,
  };

  // ---- weekly timetable (Mon..Sat) for the child's class ----
  const timetable = all(
    `SELECT ts.id, ts.day_of_week, ts.start_time, ts.end_time, ts.room,
       s.${subjCol} subject_name, t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.class_id = ? AND ts.academic_year_id = ? AND ts.day_of_week BETWEEN 1 AND 6
     ORDER BY ts.day_of_week, ts.start_time`,
    [classId, yearId]
  );

  // ---- finance: invoices + payments + outstanding balance ----
  const invoices = all<{ id: number; invoice_no: string; period: string | null; status: string; due_date: string | null; total: number; paid: number }>(
    `SELECT i.id, i.invoice_no, i.period, i.status, i.due_date,
       (SELECT COALESCE(SUM(amount), 0) FROM invoice_items WHERE invoice_id = i.id) total,
       (SELECT COALESCE(SUM(amount), 0) FROM payment_allocations WHERE invoice_id = i.id) paid
     FROM invoices i
     WHERE i.student_id = ? AND i.status != 'void'
     ORDER BY i.period DESC, i.id DESC`,
    [id]
  );
  const payments = all<{ id: number; receipt_no: string; amount: number; method: string; payment_date: string; reference: string | null }>(
    "SELECT id, receipt_no, amount, method, payment_date, reference FROM payments WHERE student_id = ? ORDER BY payment_date DESC, id DESC",
    [id]
  );
  const balance = invoices.reduce((acc, i) => acc + (i.total - i.paid), 0);
  const finance = { invoices, payments, balance: Math.round(balance * 100) / 100 };

  // ---- homework of the child's class ----
  const homework = all(
    `SELECT a.id, a.title, a.description, a.assigned_date, a.due_date,
       s.${subjCol} subject_name, t.first_name || ' ' || t.last_name teacher_name
     FROM assignments a
     JOIN subjects s ON s.id = a.subject_id
     JOIN teachers t ON t.id = a.teacher_id
     WHERE a.class_id = ? AND a.status = 'active'
     ORDER BY a.due_date ASC, a.id ASC`,
    [classId]
  );

  // ---- observations shared with parents ----
  const observations = all(
    `SELECT o.id, o.date, o.category, o.note, s.${subjCol} subject_name,
       t.first_name || ' ' || t.last_name teacher_name
     FROM observations o
     LEFT JOIN subjects s ON s.id = o.subject_id
     JOIN teachers t ON t.id = o.teacher_id
     WHERE o.student_id = ? AND o.visible_to_parent = 1
     ORDER BY o.date DESC, o.id DESC`,
    [id]
  );

  // ---- announcements for parents of this class ----
  const announcements = all(
    `SELECT a.id, a.title, a.body, a.priority, a.audience, a.publish_date, a.expiry_date,
       u.full_name author_name, c.name class_name
     FROM announcements a
     LEFT JOIN users u ON u.id = a.author_id
     LEFT JOIN classes c ON c.id = a.class_id
     WHERE (a.audience IN ('all', 'parents') OR (a.audience = 'class' AND a.class_id = ?))
       AND a.publish_date <= ? AND (a.expiry_date IS NULL OR a.expiry_date >= ?)
     ORDER BY a.publish_date DESC, a.id DESC LIMIT 20`,
    [classId, today, today]
  );

  return ok({ student, attendance, grades, timetable, finance, homework, observations, announcements });
}
