import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get, all } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

/** Printable class roster — school-branded, RTL-aware. */
export default async function ClassListPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const classId = Number(id) || 0;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const cls = get<{ id: number; name: string; level_name: string; year_name: string; room: string | null; homeroom_name: string | null }>(
    `SELECT c.id, c.name, gl.name level_name, ay.name year_name, c.room,
       t.first_name || ' ' || t.last_name homeroom_name
     FROM classes c
     JOIN grade_levels gl ON gl.id = c.grade_level_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     LEFT JOIN teachers t ON t.id = c.homeroom_teacher_id
     WHERE c.id = ? AND c.school_id = ?`,
    [classId, SID]
  );
  if (!cls) notFound();

  // permission scoping mirrors the app
  if (user.role === "teacher" && user.teacher_id) {
    const allowed = get<{ x: number }>("SELECT 1 x FROM teacher_assignments WHERE teacher_id = ? AND class_id = ?", [
      user.teacher_id,
      classId,
    ]);
    if (!allowed) notFound();
  }
  if (user.role === "parent" && user.parent_id) {
    const linked = get<{ x: number }>(
      "SELECT 1 x FROM student_parent_links spl JOIN students s ON s.id = spl.student_id WHERE spl.parent_id = ? AND s.class_id = ?",
      [user.parent_id, classId]
    );
    if (!linked) notFound();
  }

  const students = all<{ id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null; gender: string; birth_date: string | null }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.gender, s.birth_date
     FROM students s WHERE s.class_id = ? AND s.status = 'active' AND s.school_id = ?
     ORDER BY s.last_name, s.first_name`,
    [classId, SID]
  );

  const fullName = (s: { first_name: string; last_name: string; name_ar: string | null }) =>
    lang === "ar" && s.name_ar ? s.name_ar : `${s.first_name} ${s.last_name}`;

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.classListTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <h2 className="text-base font-semibold mb-1">
        {cls.name} — {cls.level_name}
      </h2>
      <p className="text-[11px] text-[#4a5a6e] mb-4">
        {t("common.schoolYear")}: {cls.year_name}
        {cls.homeroom_name ? ` · ${t("print.homeroom")}: ${cls.homeroom_name}` : ""}
        {` · ${t("classes.studentCount", { n: students.length })}`}
      </p>

      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-[#f6f8fb]">
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold w-12">{t("print.no")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold">{t("students.studentNo")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold">{t("common.fullName")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold">{t("common.gender")}</th>
            <th className="border border-[#dce8f2] px-2 py-2 text-start font-semibold">{t("students.birthDate")}</th>
          </tr>
        </thead>
        <tbody>
          {students.length === 0 && (
            <tr>
              <td colSpan={5} className="border border-[#dce8f2] px-2 py-6 text-center text-[#8b98a9]">{t("classes.noStudents")}</td>
            </tr>
          )}
          {students.map((s, i) => (
            <tr key={s.id}>
              <td className="border border-[#dce8f2] px-2 py-2 tabular-nums text-[#4a5a6e]">{i + 1}</td>
              <td className="border border-[#dce8f2] px-2 py-2 font-mono text-[11px]" dir="ltr">{s.student_no}</td>
              <td className="border border-[#dce8f2] px-2 py-2">{fullName(s)}</td>
              <td className="border border-[#dce8f2] px-2 py-2">{t(s.gender === "male" ? "common.male" : "common.female")}</td>
              <td className="border border-[#dce8f2] px-2 py-2" dir="ltr">{s.birth_date ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-8 text-[10px] text-[#8b98a9]">
        {t("common.generatedAt", { date: schoolToday(SID) })} · {t("print.poweredBy")}
      </p>
    </div>
  );
}
