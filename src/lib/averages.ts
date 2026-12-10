import { all } from "./db";

/**
 * Weighted average engine (server-side) — used by the reports API and the
 * printable report card. All mathematics follow one convention:
 *
 *   subjectAvg  = Σ(score / max_score × 20 × grade.coefficient) / Σ(grade.coefficient)
 *   generalAvg  = Σ(subjectAvg × subject.coefficient) / Σ(subject.coefficient)
 *
 * Subjects without grades for a student are excluded (missing grades never
 * penalise the average).
 */

export interface GradeAgg {
  student_id: number;
  subject_id: number;
  wsum: number;
  wcoef: number;
}

/** subject id → subject coefficient */
export function subjectCoefficients(): Map<number, number> {
  const rows = all<{ id: number; coefficient: number }>("SELECT id, coefficient FROM subjects");
  return new Map(rows.map((r) => [r.id, r.coefficient]));
}

/** Per-(student, subject) weighted aggregates for one class, optionally one term. */
export function classGradeAggs(classId: number, termId: number | null): GradeAgg[] {
  return all<GradeAgg>(
    `SELECT g.student_id, g.subject_id,
       SUM(g.score / g.max_score * 20 * g.coefficient) wsum,
       SUM(g.coefficient) wcoef
     FROM grades g
     WHERE g.class_id = ? ${termId ? "AND g.term_id = ?" : ""}
     GROUP BY g.student_id, g.subject_id`,
    termId ? [classId, termId] : [classId]
  );
}

/** General weighted average per student (Map: student id → average /20). */
export function generalAverages(aggs: GradeAgg[], coefs: Map<number, number>): Map<number, number> {
  const acc = new Map<number, { s: number; c: number }>();
  for (const a of aggs) {
    if (!a.wcoef) continue;
    const subCoef = coefs.get(a.subject_id) ?? 1;
    const avg = a.wsum / a.wcoef;
    const cur = acc.get(a.student_id) ?? { s: 0, c: 0 };
    cur.s += avg * subCoef;
    cur.c += subCoef;
    acc.set(a.student_id, cur);
  }
  const out = new Map<number, number>();
  for (const [sid, { s, c }] of acc) if (c > 0) out.set(sid, s / c);
  return out;
}

/** Per-subject detail for one student (used by the report card). */
export interface StudentSubjectAgg extends GradeAgg {
  n: number;
}

export function studentSubjectAggs(studentId: number, classId: number, termId: number | null): StudentSubjectAgg[] {
  return all<StudentSubjectAgg>(
    `SELECT g.student_id, g.subject_id,
       SUM(g.score / g.max_score * 20 * g.coefficient) wsum,
       SUM(g.coefficient) wcoef,
       COUNT(*) n
     FROM grades g
     WHERE g.student_id = ? AND g.class_id = ? ${termId ? "AND g.term_id = ?" : ""}
     GROUP BY g.subject_id`,
    termId ? [studentId, classId, termId] : [studentId, classId]
  );
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
