import { all, get, run, tx } from "./db";
import { getSettings, currentAcademicYearId, schoolToday, DEFAULT_SCHOOL_ID } from "./settings";

/**
 * Student progress intelligence — transparent, explainable rules computed
 * ONLY from recorded data (grades, attendance, assignments). No grade, score,
 * diagnosis or reason is ever invented: every insight carries the numbers it
 * was derived from.
 *
 * Rules (all thresholds are stated here and in the UI):
 * - grade_drop:        subject average fell ≥ 2 points (/20) vs the previous
 *                      term, with at least one grade in each term.
 * - grade_improvement: subject average rose ≥ 2 points (/20).
 * - below_pass_mark:   subject average of the current term below the school's
 *                      pass mark (default 10/20), with ≥ 2 grades.
 * - attendance_decline: current-month attendance rate < 80% AND ≥ 15 points
 *                      lower than the previous month (both months with records).
 * - incomplete_assignments: ≥ 3 past-due assignments not submitted.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface SubjectTrend {
  subject_id: number;
  subject_en: string;
  subject_fr: string;
  subject_ar: string;
  current_avg: number | null;
  previous_avg: number | null;
  delta: number | null;
  grades_count: number;
}

export interface GradePoint {
  date: string;
  title: string | null;
  score: number;
  max_score: number;
  coefficient: number;
  category: string | null;
  percent: number;
  subject_id: number;
}

export interface AttendanceMonth {
  m: string;
  present: number;
  absent: number;
  late: number;
  excused: number;
  total: number;
  rate: number;
}

export interface HomeworkStats {
  total: number;
  submitted: number;
  pending: number;
  incompletePastDue: number;
}

export interface ProgressInsight {
  id: number;
  student_id: number;
  subject_id: number | null;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  data: Record<string, unknown> | null;
  status: string;
  computed_at: string;
}

export interface StudentProgress {
  student: {
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    class_name: string | null;
    class_id: number | null;
  };
  terms: { id: number; name: string; start_date: string; end_date: string }[];
  currentTermId: number | null;
  subjects: SubjectTrend[];
  grades: GradePoint[];
  attendance: {
    overallRate: number;
    currentMonthRate: number | null;
    previousMonthRate: number | null;
    monthly: AttendanceMonth[];
    totals: { present: number; absent: number; late: number; excused: number };
  };
  homework: HomeworkStats;
  generalAverage: { current: number | null; previous: number | null; delta: number | null };
  insights: InsightDraft[];
}

export function computeStudentProgress(studentId: number, schoolId: number = DEFAULT_SCHOOL_ID): StudentProgress | null {
  const student = get<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    class_id: number | null;
    class_name: string | null;
    academic_year_id: number | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.class_id,
       c.name class_name, c.academic_year_id
     FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE s.id = ? AND s.school_id = ?`,
    [studentId, schoolId]
  );
  if (!student) return null;

  const s = getSettings(schoolId);
  const passMark = Number(s.pass_mark) || 10;
  const yearId = student.academic_year_id ?? currentAcademicYearId(schoolId) ?? -1;

  const terms = all<{ id: number; name: string; start_date: string; end_date: string }>(
    "SELECT id, name, start_date, end_date FROM terms WHERE academic_year_id = ? AND school_id = ? ORDER BY start_date",
    [yearId, schoolId]
  );
  const today = schoolToday(schoolId);
  // current term = the term containing today, else the latest term
  let currentTermId: number | null = terms.find((t) => t.start_date <= today && t.end_date >= today)?.id ?? null;
  if (currentTermId === null && terms.length) currentTermId = terms[terms.length - 1].id;
  const currentIdx = terms.findIndex((t) => t.id === currentTermId);
  const previousTermId = currentIdx > 0 ? terms[currentIdx - 1].id : null;

  // ---- subject-by-subject averages (weighted, /20) per term ----
  const agg = (termId: number | null) =>
    all<{ subject_id: number; wsum: number; wcoef: number; n: number }>(
      `SELECT g.subject_id,
         SUM(g.score / g.max_score * 20 * g.coefficient) wsum,
         SUM(g.coefficient) wcoef, COUNT(*) n
       FROM grades g WHERE g.student_id = ? AND g.school_id = ? ${termId ? "AND g.term_id = ?" : ""}
       GROUP BY g.subject_id`,
      termId ? [studentId, schoolId, termId] : [studentId, schoolId]
    );
  const curAgg = new Map(agg(currentTermId).map((r) => [r.subject_id, r]));
  const prevAgg = new Map(agg(previousTermId).map((r) => [r.subject_id, r]));

  const subjects = all<{ id: number; name_en: string; name_fr: string; name_ar: string }>(
    "SELECT id, name_en, name_fr, name_ar FROM subjects WHERE school_id = ? ORDER BY id",
    [schoolId]
  );
  const subjectTrends: SubjectTrend[] = [];
  for (const sub of subjects) {
    const c = curAgg.get(sub.id);
    const p = prevAgg.get(sub.id);
    if (!c && !p) continue;
    const curAvg = c && c.wcoef ? c.wsum / c.wcoef : null;
    const prevAvg = p && p.wcoef ? p.wsum / p.wcoef : null;
    subjectTrends.push({
      subject_id: sub.id,
      subject_en: sub.name_en,
      subject_fr: sub.name_fr,
      subject_ar: sub.name_ar,
      current_avg: curAvg !== null ? r2(curAvg) : null,
      previous_avg: prevAvg !== null ? r2(prevAvg) : null,
      delta: curAvg !== null && prevAvg !== null ? r2(curAvg - prevAvg) : null,
      grades_count: (c?.n ?? 0) + (p?.n ?? 0),
    });
  }

  // ---- general average ----
  const subjectCoef = new Map(all<{ id: number; coefficient: number }>("SELECT id, coefficient FROM subjects WHERE school_id = ?", [schoolId]).map((r) => [r.id, r.coefficient]));
  const generalOf = (aggMap: Map<number, { wsum: number; wcoef: number }>) => {
    let sum = 0;
    let coef = 0;
    for (const [sid, a] of aggMap) {
      if (!a.wcoef) continue;
      const sc = subjectCoef.get(sid) ?? 1;
      sum += (a.wsum / a.wcoef) * sc;
      coef += sc;
    }
    return coef ? r2(sum / coef) : null;
  };
  const generalAverage = {
    current: generalOf(curAgg),
    previous: generalOf(prevAgg),
    delta:
      generalOf(curAgg) !== null && generalOf(prevAgg) !== null
        ? r2(generalOf(curAgg)! - generalOf(prevAgg)!)
        : null,
  };

  // ---- grades timeline ----
  const grades = all<{
    date: string;
    title: string | null;
    score: number;
    max_score: number;
    coefficient: number;
    category: string | null;
    subject_id: number;
  }>(
    `SELECT g.exam_date date, g.title, g.score, g.max_score, g.coefficient, gc.name_en category, g.subject_id
     FROM grades g LEFT JOIN grade_categories gc ON gc.id = g.category_id
     WHERE g.student_id = ? AND g.school_id = ? ORDER BY g.exam_date, g.id`,
    [studentId, schoolId]
  ).map((g) => ({ ...g, percent: g.max_score ? Math.round((g.score / g.max_score) * 100) : 0 }));

  // ---- attendance ----
  const attMonthly = all<{ m: string; present: number; absent: number; late: number; excused: number }>(
    `SELECT strftime('%Y-%m', date) m,
       SUM(status = 'present') present, SUM(status = 'absent') absent,
       SUM(status = 'late') late, SUM(status = 'excused') excused
     FROM attendance_records WHERE student_id = ? AND school_id = ? GROUP BY m ORDER BY m`,
    [studentId, schoolId]
  );
  const monthly: AttendanceMonth[] = attMonthly.map((r) => {
    const total = r.present + r.absent + r.late + r.excused;
    return { ...r, total, rate: total ? Math.round(((r.present + r.late) / total) * 100) : 0 };
  });
  const overall = attMonthly.reduce(
    (a, r) => ({ p: a.p + r.present, ab: a.ab + r.absent, l: a.l + r.late, e: a.e + r.excused }),
    { p: 0, ab: 0, l: 0, e: 0 }
  );
  const overallTotal = overall.p + overall.ab + overall.l + overall.e;
  const thisM = today.slice(0, 7);
  const cur = monthly.filter((x) => x.m === thisM);
  const curRate = cur.length ? cur[0].rate : null;
  const prevM = monthly.length >= 2 ? monthly[monthly.length - 2].rate : null;
  const attendance = {
    overallRate: overallTotal ? Math.round(((overall.p + overall.l) / overallTotal) * 100) : 0,
    currentMonthRate: curRate,
    previousMonthRate: prevM,
    monthly,
    totals: { present: overall.p, absent: overall.ab, late: overall.l, excused: overall.e },
  };

  // ---- homework ----
  const hw = get<{ total: number; submitted: number; incompletePastDue: number }>(
    `SELECT
       COUNT(*) total,
       COALESCE(SUM(COALESCE(sub.submitted, 0)), 0) submitted,
       SUM(CASE WHEN a.due_date < ? AND COALESCE(sub.submitted, 0) = 0 THEN 1 ELSE 0 END) incompletePastDue
     FROM assignments a
     LEFT JOIN assignment_submissions sub ON sub.assignment_id = a.id AND sub.student_id = ?
     WHERE a.class_id = ? AND a.status = 'active' AND a.school_id = ?`,
    [today, studentId, student.class_id ?? -1, schoolId]
  );
  const homework: HomeworkStats = {
    total: hw?.total ?? 0,
    submitted: hw?.submitted ?? 0,
    pending: (hw?.total ?? 0) - (hw?.submitted ?? 0),
    incompletePastDue: hw?.incompletePastDue ?? 0,
  };

  // ---- insights from the rules ----
  const insights = buildInsights(studentId, subjectTrends, passMark, attendance, homework);

  return {
    student: {
      id: student.id,
      student_no: student.student_no,
      first_name: student.first_name,
      last_name: student.last_name,
      name_ar: student.name_ar,
      class_name: student.class_name,
      class_id: student.class_id,
    },
    terms: terms.map((t) => ({ ...t })),
    currentTermId,
    subjects: subjectTrends,
    grades,
    attendance,
    homework,
    generalAverage,
    insights,
  };
}

interface InsightDraft {
  dedup_key: string;
  subject_id: number | null;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  data: Record<string, unknown>;
}

function buildInsights(
  studentId: number,
  subjects: SubjectTrend[],
  passMark: number,
  attendance: StudentProgress["attendance"],
  homework: HomeworkStats
): InsightDraft[] {
  const out: InsightDraft[] = [];

  for (const s of subjects) {
    if (s.current_avg !== null && s.previous_avg !== null && s.delta !== null) {
      if (s.delta <= -2) {
        out.push({
          dedup_key: `grade_drop:${studentId}:${s.subject_id}`,
          subject_id: s.subject_id,
          kind: "grade_drop",
          severity: s.delta <= -4 ? "critical" : "warning",
          title: s.subject_en,
          message: `avg ${s.previous_avg} → ${s.current_avg} (${s.delta > 0 ? "+" : ""}${s.delta})`,
          data: { previous: s.previous_avg, current: s.current_avg, delta: s.delta },
        });
      } else if (s.delta >= 2) {
        out.push({
          dedup_key: `grade_improvement:${studentId}:${s.subject_id}`,
          subject_id: s.subject_id,
          kind: "grade_improvement",
          severity: "info",
          title: s.subject_en,
          message: `avg ${s.previous_avg} → ${s.current_avg} (+${s.delta})`,
          data: { previous: s.previous_avg, current: s.current_avg, delta: s.delta },
        });
      }
    }
    if (s.current_avg !== null && s.current_avg < passMark && s.grades_count >= 2) {
      out.push({
        dedup_key: `below_pass_mark:${studentId}:${s.subject_id}`,
        subject_id: s.subject_id,
        kind: "below_pass_mark",
        severity: s.current_avg < passMark - 3 ? "critical" : "warning",
        title: s.subject_en,
        message: `avg ${s.current_avg} < pass mark ${passMark}`,
        data: { current: s.current_avg, passMark },
      });
    }
  }

  if (
    attendance.currentMonthRate !== null &&
    attendance.previousMonthRate !== null &&
    attendance.currentMonthRate < 80 &&
    attendance.currentMonthRate <= attendance.previousMonthRate - 15
  ) {
    out.push({
      dedup_key: `attendance_decline:${studentId}`,
      subject_id: null,
      kind: "attendance_decline",
      severity: attendance.currentMonthRate < 65 ? "critical" : "warning",
      title: "attendance",
      message: `rate ${attendance.previousMonthRate}% → ${attendance.currentMonthRate}% this month`,
      data: { previous: attendance.previousMonthRate, current: attendance.currentMonthRate },
    });
  }
  if (homework.incompletePastDue >= 3) {
    out.push({
      dedup_key: `incomplete_assignments:${studentId}`,
      subject_id: null,
      kind: "incomplete_assignments",
      severity: homework.incompletePastDue >= 6 ? "critical" : "warning",
      title: "homework",
      message: `${homework.incompletePastDue} past-due assignments not submitted`,
      data: { incompletePastDue: homework.incompletePastDue, total: homework.total },
    });
  }
  return out;
}

/**
 * Persist insights for a set of students (idempotent by dedup_key, acknowledged
 * state preserved) and return the active insight rows for the scope given.
 */
export function refreshProgressInsights(studentIds: number[], schoolId: number = DEFAULT_SCHOOL_ID): ProgressInsight[] {
  if (!studentIds.length) return [];
  tx(() => {
    for (const sid of studentIds) {
      const p = computeStudentProgress(sid, schoolId);
      if (!p) continue;
      for (const i of p.insights) {
        run(
          `INSERT INTO student_progress_insights (student_id, subject_id, kind, severity, title, message, data, dedup_key, computed_at)
           VALUES (?,?,?,?,?,?,?,?, datetime('now'))
           ON CONFLICT(dedup_key) DO UPDATE SET
             severity = excluded.severity, title = excluded.title, message = excluded.message,
             data = excluded.data, computed_at = excluded.computed_at`,
          [sid, i.subject_id, i.kind, i.severity, i.title, i.message, JSON.stringify(i.data), i.dedup_key]
        );
      }
    }
  });

  const ph = studentIds.map(() => "?").join(",");
  return all<ProgressInsight>(
    `SELECT i.id, i.student_id, i.subject_id, i.kind, i.severity, i.title, i.message, i.data, i.status, i.computed_at,
       s.first_name, s.last_name, s.student_no, c.name class_name
     FROM student_progress_insights i
     JOIN students s ON s.id = i.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE i.student_id IN (${ph}) AND i.status = 'active' AND s.school_id = ?
     ORDER BY CASE i.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, i.computed_at DESC
     LIMIT 200`,
    [...studentIds, schoolId]
  );
}

/** Acknowledge an insight (it stops appearing in alert feeds). Scoped to the
 *  acting school when one is given: foreign-school insights stay invisible. */
export function acknowledgeInsight(id: number, schoolId?: number): boolean {
  const res = schoolId
    ? run(
        "UPDATE student_progress_insights SET status = 'acknowledged' WHERE id = ? AND student_id IN (SELECT id FROM students WHERE school_id = ?)",
        [id, schoolId]
      )
    : run("UPDATE student_progress_insights SET status = 'acknowledged' WHERE id = ?", [id]);
  return res.changes > 0;
}
