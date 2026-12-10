import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get, all } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

/** Printable student profile — school-branded, RTL-aware. */
export default async function StudentProfilePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const student = get<{ id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null; gender: string; birth_date: string | null; address: string | null; enrollment_date: string; class_name: string | null; level_name: string | null; emergency_contact_name: string | null; emergency_contact_phone: string | null; blood_type: string | null; status: string }>(
    `SELECT s.*, c.name class_name, gl.name level_name FROM students s
     LEFT JOIN classes c ON c.id=s.class_id LEFT JOIN grade_levels gl ON gl.id=s.grade_level_id WHERE s.id = ? AND s.school_id = ?`,
    [Number(id), SID]
  );
  if (!student) notFound();

  // permission scoping mirrors the app: teacher must be assigned; parent must be linked
  if (user.role === "teacher" && user.teacher_id) {
    const allowed = get("SELECT 1 x FROM teacher_assignments WHERE teacher_id=? AND class_id=(SELECT class_id FROM students WHERE id=?)", [user.teacher_id, Number(id)]);
    if (!allowed) notFound();
  }
  if (user.role === "parent" && user.parent_id) {
    const linked = get("SELECT 1 x FROM student_parent_links WHERE parent_id=? AND student_id=?", [user.parent_id, Number(id)]);
    if (!linked) notFound();
  }

  const parents = all<{ first_name: string; last_name: string; relationship: string; phone: string | null }>(
    `SELECT p.first_name, p.last_name, p.relationship, p.phone FROM student_parent_links spl JOIN parents p ON p.id=spl.parent_id WHERE spl.student_id=? AND spl.school_id=? ORDER BY spl.is_primary DESC`,
    [Number(id), SID]
  );

  const rows: [string, string][] = [
    [t("students.studentNo"), student.student_no],
    [t("common.fullName"), `${student.first_name} ${student.last_name}`],
    ...(student.name_ar ? ([[t("students.arabicName"), student.name_ar]] as [string, string][]) : []),
    [t("common.gender"), t(student.gender === "male" ? "common.male" : "common.female")],
    [t("students.birthDate"), student.birth_date ?? "—"],
    [t("students.enrollmentDate"), student.enrollment_date],
    [t("students.gradeLevel"), student.level_name ?? "—"],
    [t("students.class"), student.class_name ?? "—"],
    [t("common.address"), student.address || "—"],
    [t("students.emergencyContact"), student.emergency_contact_name ? `${student.emergency_contact_name} · ${student.emergency_contact_phone ?? ""}` : "—"],
  ];

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("students.profile")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />
      <h2 className="text-base font-semibold mb-3">
        {student.name_ar ?? `${student.first_name} ${student.last_name}`} — {student.student_no}
      </h2>
      <table className="w-full text-sm border-collapse">
        <tbody>
          {rows.map(([k, v], i) => (
            <tr key={i} className="border-b border-[#dce8f2]">
              <th className="text-start py-2 ps-2 pe-4 w-44 text-[#4a5a6e] font-medium bg-[#f6f8fb]">{k}</th>
              <td className="py-2 px-2">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 className="text-sm font-semibold mt-5 mb-2">{t("students.parentInfo")}</h3>
      <table className="w-full text-sm border-collapse">
        <tbody>
          {parents.length === 0 && (
            <tr><td className="py-2 text-[#4a5a6e]">—</td></tr>
          )}
          {parents.map((p, i) => (
            <tr key={i} className="border-b border-[#dce8f2]">
              <td className="py-2 px-2">{p.first_name} {p.last_name}</td>
              <td className="py-2 px-2">{t(p.relationship === "father" ? "parents.father" : p.relationship === "mother" ? "parents.mother" : "parents.guardian")}</td>
              <td className="py-2 px-2" dir="ltr">{p.phone ?? "—"}</td>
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
