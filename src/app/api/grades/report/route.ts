import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";

/** Computed report cards. Ranking is enabled (school policy) — ranks are
 *  computed on term averages rounded to 2 decimals. Missing grades are
 *  excluded from every average, never counted as 0.
 *
 *  Averages:
 *   subjectAvg = Σ(score / max_score × 20 × gradeCoefficient) / Σ(gradeCoefficients)
 *   termAvg    = Σ(subjectAvg × subjectCoefficient) / Σ(subjectCoefficients) */

const r2 = (x: number | null | undefined): number | null =>
  x === null || x === undefined || !Number.isFinite(x) ? null : Number(x.toFixed(2));

interface GradeRowLite {
  student_id: number;
  subject_id: number;
  score: number;
  max_score: number;
  coefficient: number;
  subject_coefficient: number;
}

/** Per-student subject averages for a whole class. */
function classAverages(classId: number, termId: number | null): Map<number, Map<number, number>> {
  const termFilter = termId !== null ? "g.term_id = ?" : "g.term_id IS NULL";
  const rows = all<GradeRowLite>(
    `SELECT g.student_id, g.subject_id, g.score, g.max_score, g.coefficient, s.coefficient subject_coefficient
     FROM grades g
     JOIN students st ON st.id = g.student_id
     JOIN subjects s ON s.id = g.subject_id
     WHERE st.class_id = ? AND st.status = 'active' AND ${termFilter}`,
    termId !== null ? [classId, termId] : [classId]
  );
  // student → subject → {sum, coefSum}
  const acc = new Map<number, Map<number, { sum: number; coef: number }>>();
  for (const g of rows) {
    let bySubject = acc.get(g.student_id);
    if (!bySubject) {
      bySubject = new Map();
      acc.set(g.student_id, bySubject);
    }
    let a = bySubject.get(g.subject_id);
    if (!a) {
      a = { sum: 0, coef: 0 };
      bySubject.set(g.subject_id, a);
    }
    a.sum += (g.score / g.max_score) * 20 * g.coefficient;
    a.coef += g.coefficient;
  }
  const out = new Map<number, Map<number, number>>();
  for (const [sid, bySubject] of acc) {
    const avg = new Map<number, number>();
    for (const [subId, a] of bySubject) avg.set(subId, a.coef > 0 ? a.sum / a.coef : 0);
    out.set(sid, avg);
  }
  return out;
}

/** Term average from per-subject averages (weighted by subject coefficient). */
function termAverageFrom(subjectAvgs: Map<number, number>, subjectCoefs: Map<number, number>): number | null {
  let sum = 0;
  let coef = 0;
  for (const [subId, avg] of subjectAvgs) {
    const c = subjectCoefs.get(subId) ?? 1;
    sum += avg * c;
    coef += c;
  }
  if (!coef) return null;
  return sum / coef;
}

/** Resolve term: explicit param → validate; else the term containing today
 *  (school timezone date), else the latest term of the current year. */
function resolveTerm(termParam: string | null): { term: { id: number; name: string } | null; prevTerm: { id: number; name: string } | null } {
  const yearId = currentAcademicYearId();
  const terms = all<{ id: number; name: string; start_date: string }>(
    "SELECT id, name, start_date FROM terms WHERE academic_year_id = ? ORDER BY start_date, id",
    [yearId ?? -1]
  );
  if (termParam) {
    const id = Number(termParam);
    const idx = terms.findIndex((t) => t.id === id);
    if (idx < 0) return { term: null, prevTerm: null };
    return { term: { id, name: terms[idx].name }, prevTerm: idx > 0 ? terms[idx - 1] : null };
  }
  if (!terms.length) return { term: null, prevTerm: null };
  const today = new Date().toISOString().slice(0, 10);
  const currentIdx = terms.findIndex((t) => t.start_date <= today);
  const idx = currentIdx >= 0 ? currentIdx : terms.length - 1;
  return { term: { id: terms[idx].id, name: terms[idx].name }, prevTerm: idx > 0 ? terms[idx - 1] : null };
}

/** GET /api/grades/report?student_id=&term_id=  → one student's report card
 *  GET /api/grades/report?class_id=&term_id=   → full class table with ranks */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "super_admin" && user.role !== "admin" && user.role !== "teacher" && user.role !== "parent") {
    return fail("forbidden", 403);
  }
  // parents have no grades.read permission but may read their children's reports
  const denied = guard(user, "grades.read");
  if (denied && user.role !== "parent") return denied;

  const p = req.nextUrl.searchParams;
  const studentId = Number(p.get("student_id")) || 0;
  const classId = Number(p.get("class_id")) || 0;
  if (!studentId && !classId) return fail("bad_request", 400, "student_id_or_class_id_required");

  const teacherClasses = user.role === "teacher" ? teacherClassIds(user) : [];

  // ------------------------------------------------ class table mode
  if (classId) {
    if (user.role === "parent") return fail("forbidden", 403);
    const cls = get<{ id: number; name: string }>("SELECT id, name FROM classes WHERE id = ?", [classId]);
    if (!cls) return fail("not_found", 404);
    if (user.role === "teacher" && !teacherClasses.includes(classId)) return fail("forbidden", 403);

    const { term } = resolveTerm(p.get("term_id"));
    const termId = term?.id ?? null;
    const subjectCoefs = new Map(
      all<{ id: number; coefficient: number }>("SELECT id, coefficient FROM subjects").map((s) => [s.id, s.coefficient])
    );
    const subjects = all<{ id: number; name_ar: string; name_en: string; name_fr: string; coefficient: number }>(
      "SELECT id, name_ar, name_en, name_fr, coefficient FROM subjects ORDER BY id"
    );

    const students = all<{ id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null }>(
      `SELECT id, student_no, first_name, last_name, name_ar FROM students
       WHERE class_id = ? AND status = 'active' ORDER BY last_name, first_name`,
      [classId]
    );

    const avgs = classAverages(classId, termId);
    const termAvgs: { id: number; avg: number | null }[] = students.map((s) => {
      const subjectAvgs = avgs.get(s.id);
      return { id: s.id, avg: subjectAvgs ? termAverageFrom(subjectAvgs, subjectCoefs) : null };
    });

    // competition ranking among students that have a term average
    const withAvg = termAvgs
      .filter((t) => t.avg !== null)
      .map((t) => ({ id: t.id, avg: Number(t.avg!.toFixed(2)) }));
    withAvg.sort((a, b) => b.avg - a.avg);
    const rankOf = new Map<number, number>();
    let lastAvg: number | null = null;
    let lastRank = 0;
    withAvg.forEach((t, i) => {
      const rank = lastAvg !== null && Math.abs(t.avg - lastAvg) < 1e-9 ? lastRank : i + 1;
      rankOf.set(t.id, rank);
      lastAvg = t.avg;
      lastRank = rank;
    });

    const classAverage = withAvg.length ? r2(withAvg.reduce((a, t) => a + t.avg, 0) / withAvg.length) : null;

    const rows = students.map((s) => {
      const subjectAvgs = avgs.get(s.id) ?? new Map<number, number>();
      const averages: Record<string, number> = {};
      for (const [subId, v] of subjectAvgs) averages[String(subId)] = r2(v) ?? 0;
      return {
        ...s,
        averages,
        termAverage: r2(termAvgs.find((t) => t.id === s.id)?.avg ?? null),
        rank: rankOf.get(s.id) ?? null,
      };
    });

    return ok({ class: cls, term, subjects, students: rows, classAverage });
  }

  // ------------------------------------------------ student report mode
  const student = get<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    class_id: number | null;
    class_name: string | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.class_id, c.name class_name
     FROM students s LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.id = ? AND s.status = 'active'`,
    [studentId]
  );
  if (!student) return fail("not_found", 404);

  if (user.role === "teacher" && !teacherClasses.includes(student.class_id ?? 0)) return fail("forbidden", 403);
  if (user.role === "parent" && !parentStudentIds(user).includes(studentId)) return fail("forbidden", 403);

  const { term, prevTerm } = resolveTerm(p.get("term_id"));
  const termId = term?.id ?? null;
  const termFilter = termId !== null ? "g.term_id = ?" : "g.term_id IS NULL";

  const subjectRows = all<{
    subject_id: number;
    name_ar: string;
    name_en: string;
    name_fr: string;
    coefficient: number;
    grade_id: number;
    title: string;
    score: number;
    max_score: number;
    g_coef: number;
    exam_date: string;
    category_code: string | null;
    cat_ar: string | null;
    cat_en: string | null;
    cat_fr: string | null;
  }>(
    `SELECT g.subject_id, s.name_ar, s.name_en, s.name_fr, s.coefficient,
       g.id grade_id, g.title, g.score, g.max_score, g.coefficient g_coef, g.exam_date,
       gc.code category_code, gc.name_ar cat_ar, gc.name_en cat_en, gc.name_fr cat_fr
     FROM grades g
     JOIN subjects s ON s.id = g.subject_id
     LEFT JOIN grade_categories gc ON gc.id = g.category_id
     WHERE g.student_id = ? AND ${termFilter}
     ORDER BY s.id, g.exam_date, g.id`,
    termId !== null ? [studentId, termId] : [studentId]
  );

  interface SubjectBlock {
    subject_id: number;
    name_ar: string;
    name_en: string;
    name_fr: string;
    coefficient: number;
    average: number;
    grades: {
      id: number;
      title: string;
      score: number;
      max_score: number;
      coefficient: number;
      exam_date: string;
      category_code: string | null;
      category_ar: string | null;
      category_en: string | null;
      category_fr: string | null;
    }[];
  }
  const subjects: SubjectBlock[] = [];
  const bySubject = new Map<number, SubjectBlock>();
  for (const row of subjectRows) {
    let block = bySubject.get(row.subject_id);
    if (!block) {
      block = {
        subject_id: row.subject_id,
        name_ar: row.name_ar,
        name_en: row.name_en,
        name_fr: row.name_fr,
        coefficient: row.coefficient,
        average: 0,
        grades: [],
      };
      bySubject.set(row.subject_id, block);
      subjects.push(block);
    }
    block.grades.push({
      id: row.grade_id,
      title: row.title,
      score: row.score,
      max_score: row.max_score,
      coefficient: row.g_coef,
      exam_date: row.exam_date,
      category_code: row.category_code,
      category_ar: row.cat_ar,
      category_en: row.cat_en,
      category_fr: row.cat_fr,
    });
  }

  let termAvg: number | null = null;
  if (subjects.length) {
    let sum = 0;
    let coef = 0;
    for (const block of subjects) {
      let sSum = 0;
      let sCoef = 0;
      for (const g of block.grades) {
        sSum += (g.score / g.max_score) * 20 * g.coefficient;
        sCoef += g.coefficient;
      }
      block.average = sCoef > 0 ? Number((sSum / sCoef).toFixed(2)) : 0;
      sum += block.average * block.coefficient;
      coef += block.coefficient;
    }
    termAvg = coef > 0 ? sum / coef : null;
  }

  // class context: class average + rank (computed the same way for everyone)
  const classId2 = student.class_id ?? 0;
  let classAverage: number | null = null;
  let rank: number | null = null;
  let totalStudents = 0;
  if (classId2) {
    const classAvgs = classAverages(classId2, termId);
    const classmates = all<{ id: number }>("SELECT id FROM students WHERE class_id = ? AND status = 'active'", [classId2]);
    totalStudents = classmates.length;
    const allSubjectCoefs = new Map(
      all<{ id: number; coefficient: number }>("SELECT id, coefficient FROM subjects").map((s) => [s.id, s.coefficient])
    );
    const classTermAvgs = classmates
      .map((c) => (classAvgs.get(c.id) ? termAverageFrom(classAvgs.get(c.id)!, allSubjectCoefs) : null))
      .filter((x): x is number => x !== null);
    if (classTermAvgs.length) {
      classAverage = r2(classTermAvgs.reduce((a, b) => a + b, 0) / classTermAvgs.length);
      const mine = r2(termAvg);
      if (mine !== null) {
        const sorted = classTermAvgs.map((x) => Number(x.toFixed(2))).sort((a, b) => b - a);
        rank = 1 + sorted.filter((x) => x > mine + 1e-9).length;
      }
    }
  }

  // trend vs previous term (same academic year), when it exists
  let trend: "improving" | "stable" | "declining" | null = null;
  let previousAverage: number | null = null;
  if (prevTerm && termId !== null) {
    const prevRows = all<{ score: number; max_score: number; coefficient: number; subject_id: number; subject_coefficient: number }>(
      `SELECT g.score, g.max_score, g.coefficient, g.subject_id, s.coefficient subject_coefficient
       FROM grades g JOIN subjects s ON s.id = g.subject_id
       WHERE g.student_id = ? AND g.term_id = ?`,
      [studentId, prevTerm.id]
    );
    const prevBySubject = new Map<number, { sum: number; coef: number }>();
    const prevSubjectCoefs = new Map<number, number>();
    for (const g of prevRows) {
      const a = prevBySubject.get(g.subject_id) ?? { sum: 0, coef: 0 };
      a.sum += (g.score / g.max_score) * 20 * g.coefficient;
      a.coef += g.coefficient;
      prevBySubject.set(g.subject_id, a);
      prevSubjectCoefs.set(g.subject_id, g.subject_coefficient);
    }
    const prevSubjectAvgs = new Map<number, number>();
    for (const [subId, a] of prevBySubject) prevSubjectAvgs.set(subId, a.coef > 0 ? a.sum / a.coef : 0);
    const prevAvg = termAverageFrom(prevSubjectAvgs, prevSubjectCoefs);
    const curAvg = termAvg;
    if (prevAvg !== null && curAvg !== null) {
      previousAverage = r2(prevAvg);
      const diff = curAvg - prevAvg;
      trend = Math.abs(diff) < 0.01 ? "stable" : diff > 0 ? "improving" : "declining";
    }
  }

  return ok({
    student,
    term,
    subjects,
    termAverage: r2(termAvg),
    classAverage,
    rank,
    totalStudents,
    trend,
    previousAverage,
    // snake_case aliases (consumed by the parent portal's loosely-probed client)
    term_average: r2(termAvg),
    class_average: classAverage,
    previous_average: previousAverage,
    total: totalStudents,
  });
}
