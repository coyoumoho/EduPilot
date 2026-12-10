import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get, all } from "@/lib/db";
import { getLang, getDict, translate, weekdayNames } from "@/lib/i18n";
import { schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

interface Session {
  id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string | null;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  teacher_name: string;
}

/** Printable weekly timetable for one class — school-branded, RTL-aware. */
export default async function TimetablePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const classId = Number(id) || 0;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);
  const weekdays = weekdayNames(lang, true).slice(0, 6);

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

  const sessions = all<Session>(
    `SELECT ts.id, ts.day_of_week, ts.start_time, ts.end_time, ts.room,
       sub.name_ar subject_ar, sub.name_fr subject_fr, sub.name_en subject_en,
       t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects sub ON sub.id = ts.subject_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.class_id = ? AND ts.school_id = ?
     ORDER BY ts.day_of_week, ts.start_time`,
    [classId, SID]
  );

  const subjectName = (s: { subject_ar: string; subject_fr: string; subject_en: string }) =>
    lang === "ar" ? s.subject_ar : lang === "fr" ? s.subject_fr : s.subject_en;

  const timeRows = [...new Set(sessions.map((s) => s.start_time))].sort((a, b) => a.localeCompare(b));
  const cellSessions = (day: number, start: string) =>
    sessions.filter((s) => s.day_of_week === day && s.start_time === start);

  const totalHours = sessions.reduce((acc, s) => {
    const [h1, m1] = s.start_time.split(":").map(Number);
    const [h2, m2] = s.end_time.split(":").map(Number);
    return acc + (h2 * 60 + m2 - (h1 * 60 + m1)) / 60;
  }, 0);

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.timetableTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <h2 className="text-base font-semibold mb-1">
        {cls.name} — {cls.level_name}
      </h2>
      <p className="text-[11px] text-[#4a5a6e] mb-4">
        {t("common.schoolYear")}: {cls.year_name}
        {cls.homeroom_name ? ` · ${t("print.homeroom")}: ${cls.homeroom_name}` : ""}
        {cls.room ? ` · ${t("classes.room")}: ${cls.room}` : ""}
        {` · ${t("rep.weeklyHours")}: ${totalHours.toFixed(1)} ${t("tt.hours")}`}
      </p>

      {sessions.length === 0 ? (
        <p className="text-sm text-[#4a5a6e] py-8">{t("tt.noSessions")}</p>
      ) : (
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              <th className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start w-20 font-semibold">{t("common.time")}</th>
              {weekdays.map((d, i) => (
                <th key={i} className="border border-[#dce8f2] bg-[#f6f8fb] px-2 py-2 text-start font-semibold">{d}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {timeRows.map((time) => (
              <tr key={time}>
                <td className="border border-[#dce8f2] px-2 py-2 font-mono font-semibold tabular-nums" dir="ltr">{time}</td>
                {[1, 2, 3, 4, 5, 6].map((day) => {
                  const cell = cellSessions(day, time);
                  return (
                    <td key={day} className="border border-[#dce8f2] px-2 py-2 align-top">
                      {cell.map((s) => (
                        <div key={s.id} className="leading-snug">
                          <p className="font-semibold">{subjectName(s)}</p>
                          <p className="text-[10px] text-[#4a5a6e]">
                            {s.teacher_name}
                            {s.room ? ` · ${s.room}` : ""}
                            <span dir="ltr">{` · ${s.start_time}–${s.end_time}`}</span>
                          </p>
                        </div>
                      ))}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="mt-8 text-[10px] text-[#8b98a9]">
        {t("common.generatedAt", { date: schoolToday(SID) })} · {t("print.poweredBy")}
      </p>
    </div>
  );
}
