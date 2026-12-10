import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get, all } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";
import { classGradeAggs, generalAverages, subjectCoefficients, round2 } from "@/lib/averages";

/** Printable report card — computed live from the grades tables with the same
 *  weighted mathematics as the performance report. `?term=` optional (default:
 *  latest term with grades for the student). */
export default async function ReportCardPrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ term?: string }>;
}) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const sp = await searchParams;
  const studentId = Number(id) || 0;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const student = get<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    class_id: number;
    class_name: string | null;
    level_name: string | null;
    homeroom_name: string | null;
    birth_date: string | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.class_id, s.birth_date,
       c.name class_name, gl.name level_name,
       ht.first_name || ' ' || ht.last_name homeroom_name
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
     LEFT JOIN teachers ht ON ht.id = c.homeroom_teacher_id
     WHERE s.id = ? AND s.school_id = ?`,
    [studentId, SID]
  );
  if (!student || !student.class_id) notFound();

  // permission scoping mirrors the app: teacher assigned / parent linked
  if (user.role === "teacher" && user.teacher_id) {
    const allowed = get<{ x: number }>("SELECT 1 x FROM teacher_assignments WHERE teacher_id = ? AND class_id = ?", [
      user.teacher_id,
      student.class_id,
    ]);
    if (!allowed) notFound();
  }
  if (user.role === "parent" && user.parent_id) {
    const linked = get<{ x: number }>("SELECT 1 x FROM student_parent_links WHERE parent_id = ? AND student_id = ?", [
      user.parent_id,
      studentId,
    ]);
    if (!linked) notFound();
  }

  // ---- term resolution ----------------------------------------------------
  const termParam = Number(sp.term) || 0;
  let term = termParam
    ? get<{ id: number; name: string; start_date: string; end_date: string }>(
        "SELECT id, name, start_date, end_date FROM terms WHERE id = ? AND school_id = ?",
        [termParam, SID]
      )
    : null;
  if (!term) {
    term = get<{ id: number; name: string; start_date: string; end_date: string }>(
      `SELECT t.id, t.name, t.start_date, t.end_date FROM terms t
       JOIN grades g ON g.term_id = t.id WHERE g.student_id = ? AND t.school_id = ?
       ORDER BY t.end_date DESC, t.id DESC LIMIT 1`,
      [studentId, SID]
    );
  }
  if (!term) {
    term = get<{ id: number; name: string; start_date: string; end_date: string }>(
      "SELECT id, name, start_date, end_date FROM terms WHERE school_id = ? ORDER BY end_date DESC, id DESC LIMIT 1",
      [SID]
    );
  }
  const termId = term?.id ?? null;

  // ---- per-subject weighted averages ---------------------------------------
  const subjectRows = all<{
    subject_id: number;
    name_ar: string;
    name_fr: string;
    name_en: string;
    coefficient: number;
    n: number;
    wsum: number;
    wcoef: number;
  }>(
    `SELECT g.subject_id, sub.name_ar, sub.name_fr, sub.name_en, sub.coefficient,
       COUNT(*) n,
       SUM(g.score / g.max_score * 20 * g.coefficient) wsum,
       SUM(g.coefficient) wcoef
     FROM grades g JOIN subjects sub ON sub.id = g.subject_id
     WHERE g.student_id = ? AND g.class_id = ? AND g.school_id = ? ${termId ? "AND g.term_id = ?" : ""}
     GROUP BY g.subject_id ORDER BY sub.name_en`,
    termId ? [studentId, student.class_id, SID, termId] : [studentId, student.class_id, SID]
  );

  const coefs = subjectCoefficients();
  const generalMap = generalAverages(
    subjectRows.map((r) => ({ student_id: studentId, subject_id: r.subject_id, wsum: r.wsum, wcoef: r.wcoef })),
    coefs
  );
  const general = generalMap.get(studentId);
  const generalAvg = general !== undefined ? round2(general) : null;

  // ---- class average & rank ------------------------------------------------
  const classMap = generalAverages(classGradeAggs(student.class_id, termId), coefs);
  const classValues = [...classMap.values()];
  const classAverage = classValues.length ? round2(classValues.reduce((a, b) => a + b, 0) / classValues.length) : null;
  const rank =
    general !== undefined ? 1 + classValues.filter((v) => v > general).length : null;
  const classSize = classMap.size;

  // ---- appreciation label --------------------------------------------------
  const appreciation =
    generalAvg === null
      ? null
      : generalAvg >= 16
        ? t("gr.appr.excellent")
        : generalAvg >= 14
          ? t("gr.appr.veryGood")
          : generalAvg >= 12
            ? t("gr.appr.good")
            : generalAvg >= 10
              ? t("gr.appr.average")
              : generalAvg >= 8
                ? t("gr.appr.weak")
                : t("gr.appr.veryWeak");

  const subjectName = (r: { name_ar: string; name_fr: string; name_en: string }) =>
    lang === "ar" ? r.name_ar : lang === "fr" ? r.name_fr : r.name_en;
  const displayName = lang === "ar" && student.name_ar ? student.name_ar : `${student.first_name} ${student.last_name}`;

  const infoRows: [string, string][] = [
    [t("students.studentNo"), student.student_no],
    [t("common.fullName"), displayName],
    [t("students.gradeLevel"), student.level_name ?? "—"],
    [t("students.class"), student.class_name ?? "—"],
    [t("print.term"), term ? term.name : "—"],
    [t("students.birthDate"), student.birth_date ?? "—"],
  ];

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.reportCardTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <h2 className="text-base font-semibold mb-3">{t("gr.reportCard")}</h2>
      <table className="w-full text-sm border-collapse mb-5">
        <tbody>
          {infoRows.map(([k, v], i) => (
            <tr key={i} className="border-b border-[#dce8f2]">
              <th className="text-start py-1.5 ps-2 pe-4 w-44 text-[#4a5a6e] font-medium bg-[#f6f8fb]">{k}</th>
              <td className="py-1.5 px-2">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-[#f6f8fb]">
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold">{t("gr.subject")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold w-20">{t("gr.coefficient")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold w-24">{t("print.gradesCount")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold w-24">{t("gr.subjectAvg")}</th>
          </tr>
        </thead>
        <tbody>
          {subjectRows.length === 0 && (
            <tr>
              <td colSpan={4} className="border border-[#dce8f2] px-2 py-6 text-center text-[#8b98a9]">{t("gr.noGrades")}</td>
            </tr>
          )}
          {subjectRows.map((r) => {
            const avg = r.wcoef > 0 ? round2(r.wsum / r.wcoef) : null;
            return (
              <tr key={r.subject_id}>
                <td className="border border-[#dce8f2] px-2 py-2">{subjectName(r)}</td>
                <td className="border border-[#dce8f2] px-2 py-2 tabular-nums" dir="ltr">×{r.coefficient}</td>
                <td className="border border-[#dce8f2] px-2 py-2 tabular-nums">{r.n}</td>
                <td className="border border-[#dce8f2] px-2 py-2 font-semibold tabular-nums" dir="ltr">
                  {avg === null ? "—" : avg.toFixed(2)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <table className="w-full text-sm border-collapse mt-5">
        <tbody>
          <tr>
            <th className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start font-semibold">{t("print.average")}</th>
            <td className="border border-[#dce8f2] px-2 py-2 font-bold tabular-nums" dir="ltr">
              {generalAvg === null ? "—" : generalAvg.toFixed(2)} / 20
            </td>
            <th className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start font-semibold">{t("gr.classAvg")}</th>
            <td className="border border-[#dce8f2] px-2 py-2 tabular-nums" dir="ltr">
              {classAverage === null ? "—" : classAverage.toFixed(2)}
            </td>
          </tr>
          <tr>
            <th className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start font-semibold">{t("gr.rank")}</th>
            <td className="border border-[#dce8f2] px-2 py-2 font-bold tabular-nums" dir="ltr">
              {rank === null ? "—" : t("gr.rankOf", { rank, total: classSize })}
            </td>
            <th className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start font-semibold">{t("gr.appreciation")}</th>
            <td className="border border-[#dce8f2] px-2 py-2 font-semibold">{appreciation ?? "—"}</td>
          </tr>
        </tbody>
      </table>

      <div className="mt-10 flex items-end justify-between gap-8 text-xs">
        <div className="text-center">
          <p className="text-[#4a5a6e] mb-6">{t("print.signature")}</p>
          <div className="w-40 border-t border-[#12263d]" />
          {student.homeroom_name ? <p className="mt-1 text-[10px] text-[#8b98a9]">{student.homeroom_name}</p> : null}
        </div>
      </div>

      <p className="mt-8 text-[10px] text-[#8b98a9]">
        {t("common.generatedAt", { date: schoolToday(SID) })} · {t("print.poweredBy")}
      </p>
    </div>
  );
}
