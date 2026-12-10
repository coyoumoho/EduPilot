import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { computeStudentProgress } from "@/lib/progress";
import { getSettings, schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

/** Printable student progress report — every number derives from recorded data. */
export default async function ProgressReportPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const studentId = Number(id) || 0;

  const student = get<{ id: number; class_id: number | null; school_id: number }>(
    "SELECT id, class_id, school_id FROM students WHERE id = ? AND school_id = ?",
    [studentId, SID]
  );
  if (!student) notFound();

  // permission: admin any, teacher assigned classes, parent own children
  if (user.role === "teacher") {
    const ids = teacherClassIds(user);
    if (!ids.includes(student.class_id ?? -1)) notFound();
  } else if (user.role === "parent") {
    const ids = parentStudentIds(user);
    if (!ids.includes(studentId)) notFound();
  } else if (user.role !== "admin" && user.role !== "super_admin") {
    notFound();
  }

  const progress = computeStudentProgress(studentId);
  if (!progress) notFound();

  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const dict = getDict(lang);
  const t = (k: string, vars?: Record<string, string | number>) => translate(dict, k, vars);
  const s = getSettings(SID);
  const subjectName = (x: { subject_en: string; subject_fr: string; subject_ar: string }) =>
    lang === "ar" ? x.subject_ar : lang === "fr" ? x.subject_fr : x.subject_en;

  const KIND_KEY: Record<string, string> = {
    grade_drop: "prog.kind.drop",
    grade_improvement: "prog.kind.improvement",
    below_pass_mark: "prog.kind.below",
    attendance_decline: "prog.kind.attendance",
    incomplete_assignments: "prog.kind.homework",
  };

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("prog.printReport")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <div className="max-w-[720px] mx-auto space-y-4">
        {/* identity */}
        <div className="flex items-center justify-between border-b border-[var(--color-line,#dce8f2)] pb-3">
          <div>
            <p className="text-lg font-semibold">{progress.student.first_name} {progress.student.last_name}</p>
            <p className="text-xs text-[#4a5a6e] font-mono">{progress.student.student_no} · {progress.student.class_name ?? "—"}</p>
          </div>
          <div className="text-end text-xs text-[#4a5a6e]">
            <p>{t("prog.generalAvg")}: <strong>{progress.generalAverage.current ?? "—"}</strong>/20</p>
            <p>{t("prog.attOverall")}: {progress.attendance.overallRate}%</p>
            <p>{t("common.generatedAt", { date: schoolToday(SID) })}</p>
          </div>
        </div>

        {/* subject table */}
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-y border-[#dce8f2] bg-[#f5f9fc]">
              <th className="py-2 px-2 text-start font-semibold">{t("prog.subjectAvg")}</th>
              <th className="py-2 px-2 text-center font-semibold">{t("prog.previous")}</th>
              <th className="py-2 px-2 text-center font-semibold">{t("prog.current")}</th>
              <th className="py-2 px-2 text-center font-semibold">{t("prog.delta")}</th>
            </tr>
          </thead>
          <tbody>
            {progress.subjects.map((x) => (
              <tr key={x.subject_id} className="border-b border-[#eef3f8]">
                <td className="py-1.5 px-2">{subjectName(x)}</td>
                <td className="py-1.5 px-2 text-center tabular-nums">{x.previous_avg ?? "—"}</td>
                <td className="py-1.5 px-2 text-center font-semibold tabular-nums">{x.current_avg ?? "—"}</td>
                <td className="py-1.5 px-2 text-center tabular-nums">
                  {x.delta !== null ? (
                    <span className={x.delta < 0 ? "text-[#c23152]" : x.delta > 0 ? "text-[#0e7a5f]" : ""}>
                      {x.delta > 0 ? "+" : ""}
                      {x.delta}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* attendance & homework */}
        <div className="grid grid-cols-2 gap-4 text-xs">
          <div className="border border-[#dce8f2] rounded-lg p-3">
            <p className="font-semibold mb-1">{t("prog.attStats")}</p>
            <p>{t("prog.attOverall")}: {progress.attendance.overallRate}% · {t("prog.attMonth")}: {progress.attendance.currentMonthRate ?? "—"}%</p>
            <p className="text-[#4a5a6e] mt-1">
              P {progress.attendance.totals.present} · A {progress.attendance.totals.absent} · L {progress.attendance.totals.late} · E {progress.attendance.totals.excused}
            </p>
          </div>
          <div className="border border-[#dce8f2] rounded-lg p-3">
            <p className="font-semibold mb-1">{t("prog.hwStats")}</p>
            <p>{t("prog.submitted")}: {progress.homework.submitted}/{progress.homework.total}</p>
            <p>{t("prog.incomplete")}: {progress.homework.incompletePastDue}</p>
          </div>
        </div>

        {/* insights with evidence */}
        {progress.insights.length > 0 && (
          <div className="border border-[#dce8f2] rounded-lg p-3">
            <p className="font-semibold text-sm mb-1.5">{t("prog.insights")}</p>
            <ul className="text-xs space-y-1">
              {progress.insights.map((i, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="text-[#8b98a9]">•</span>
                  <span>
                    <strong>{t(KIND_KEY[i.kind] ?? i.kind)}</strong> — {i.title}: {i.message}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[10px] text-[#8b98a9] mt-2">{t("prog.rulesTitle")} — {translate(dict, "prog.subtitle")}</p>
          </div>
        )}

        <p className="text-[10px] text-[#8b98a9] text-center">{t("print.poweredBy")}</p>
      </div>
    </div>
  );
}
