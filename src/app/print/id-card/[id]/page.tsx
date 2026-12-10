import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { getSettings, currentAcademicYearId, schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

/**
 * Printable student ID card (85.6 × 54 mm proportions, landscape) with the
 * QR credential. The QR payload contains ONLY the random token — no personal
 * data is ever encoded in the code itself.
 */
export default async function StudentIdCardPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const student = get<{
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    birth_date: string | null;
    enrollment_date: string;
    class_name: string | null;
    year_name: string | null;
    photo_url: string | null;
    qr_token: string | null;
    qr_status: string | null;
  }>(
    `SELECT s.student_no, s.first_name, s.last_name, s.name_ar, s.birth_date, s.enrollment_date, s.photo_url,
       c.name class_name, ay.name year_name,
       q.token qr_token, q.status qr_status
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN academic_years ay ON ay.id = c.academic_year_id
     LEFT JOIN student_qr_codes q ON q.student_id = s.id AND q.status = 'active'
     WHERE s.id = ? AND s.school_id = ?`,
    [Number(id), SID]
  );
  if (!student) notFound();
  if (user.role !== "super_admin" && user.role !== "admin") notFound();

  const s = getSettings(SID);
  const schoolName = lang === "ar" ? s.school_name_ar : lang === "fr" ? s.school_name_fr : s.school_name_en;

  // QR encodes ONLY the random credential token (no personal data).
  const qrSvg = student.qr_token
    ? await QRCode.toString(student.qr_token, { type: "svg", margin: 1, width: 132, errorCorrectionLevel: "M" })
    : null;

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.idCardTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <div className="w-[600px] h-[380px] rounded-2xl border-2 border-[#12263d] overflow-hidden shadow-lg mx-auto bg-white">
        <div className="bg-[#12263d] text-white px-6 py-4 flex items-center justify-between">
          <div>
            <p className="text-base font-bold leading-tight">{schoolName}</p>
            <p className="text-[9px] opacity-80 tracking-widest uppercase">{t("print.idCardTitle")}</p>
          </div>
          <div className="size-10 rounded-full bg-teal-500/30 border border-teal-300/40 flex items-center justify-center text-teal-200 font-bold">
            {s.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={s.logo} alt="" className="size-8 object-contain" />
            ) : (
              "E"
            )}
          </div>
        </div>
        <div className="px-6 py-5 flex gap-6 items-start">
          {student.photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={student.photo_url} alt="" className="size-28 rounded-xl object-cover border border-[#bcd2e5] shrink-0" />
          ) : (
            <div className="size-28 rounded-xl bg-[#dce8f2] border border-[#bcd2e5] flex items-center justify-center text-3xl font-semibold text-[#5d8bb1] shrink-0">
              {student.first_name[0]}
              {student.last_name[0]}
            </div>
          )}
          <div className="grow space-y-2.5 text-sm min-w-0">
            <p className="text-lg font-semibold leading-tight">
              {student.first_name} {student.last_name}
            </p>
            {student.name_ar && <p dir="rtl" className="text-sm text-[#4a5a6e]">{student.name_ar}</p>}
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] pt-1">
              <div>
                <span className="text-[#8b98a9] block text-[9px] uppercase tracking-wide">{t("students.studentNo")}</span>
                <span className="font-mono">{student.student_no}</span>
              </div>
              <div>
                <span className="text-[#8b98a9] block text-[9px] uppercase tracking-wide">{t("students.class")}</span>
                <span>{student.class_name ?? "—"}</span>
              </div>
              <div>
                <span className="text-[#8b98a9] block text-[9px] uppercase tracking-wide">{t("qr.issuedAt")}</span>
                <span>{student.year_name ?? "—"}</span>
              </div>
              <div>
                <span className="text-[#8b98a9] block text-[9px] uppercase tracking-wide">{t("students.birthDate")}</span>
                <span>{student.birth_date ?? "—"}</span>
              </div>
            </div>
          </div>
          <div className="shrink-0 text-center">
            {qrSvg ? (
              <div className="w-[110px]" dangerouslySetInnerHTML={{ __html: qrSvg }} />
            ) : (
              <div className="w-[110px] h-[110px] rounded-lg border-2 border-dashed border-[#bcd2e5] flex items-center justify-center text-[9px] text-[#8b98a9] p-2 text-center">
                {t("qr.noCard")}
              </div>
            )}
            <p className="text-[8px] text-[#8b98a9] mt-1">{t("qr.privacyNote").slice(0, 42)}…</p>
          </div>
        </div>
        <div className="px-6 pb-4 mt-1 border-t border-dashed border-[#dce8f2] pt-3 flex items-center justify-between text-[9px] text-[#8b98a9]">
          <span>{t("common.generatedAt", { date: schoolToday(SID) })}</span>
          <span>{t("print.poweredBy")}</span>
        </div>
      </div>
    </div>
  );
}
