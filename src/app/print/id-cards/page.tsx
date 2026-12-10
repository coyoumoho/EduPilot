import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { all, get } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { getSettings, schoolToday, currentAcademicYearId } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

/**
 * Batch ID cards — one page with the full card set of a class (2 per row).
 * Only students WITH an active QR credential are printed; a note lists the
 * students still missing a card so the administration can issue them.
 */
export default async function ClassIdCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ class_id?: string }>;
}) {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role !== "super_admin" && user.role !== "admin") redirect("/admin/qr");
  const SID = schoolIdOf(user);

  const sp = await searchParams;
  const classId = Number(sp.class_id) || 0;
  const yearId = currentAcademicYearId(SID) ?? -1;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);
  const s = getSettings(SID);
  const schoolName = lang === "ar" ? s.school_name_ar : lang === "fr" ? s.school_name_fr : s.school_name_en;

  const klass = get<{ id: number; name: string; year_name: string }>(
    `SELECT c.id, c.name, ay.name year_name FROM classes c LEFT JOIN academic_years ay ON ay.id = c.academic_year_id WHERE c.id = ? AND c.school_id = ?`,
    [classId, SID]
  );
  if (!klass) redirect("/admin/qr");

  const rows = all<{
    id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    name_ar: string | null;
    photo_url: string | null;
    qr_token: string | null;
  }>(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.name_ar, s.photo_url, q.token qr_token
     FROM students s
     LEFT JOIN student_qr_codes q ON q.student_id = s.id AND q.status = 'active'
     WHERE s.class_id = ? AND s.status = 'active' AND s.school_id = ?
     ORDER BY s.last_name, s.first_name`,
    [classId, SID]
  );

  const withQr = rows.filter((r) => r.qr_token);
  const withoutQr = rows.filter((r) => !r.qr_token);

  const cards = await Promise.all(
    withQr.map(async (r) => ({
      ...r,
      qrSvg: await QRCode.toString(r.qr_token!, { type: "svg", margin: 1, width: 110, errorCorrectionLevel: "M" }),
    }))
  );

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={`${t("print.idCardTitle")} — ${klass.name}`} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      <div className="max-w-[1100px] mx-auto">
        <div className="grid grid-cols-2 gap-4 print-gap">
          {cards.map((c) => (
            <div key={c.id} className="w-[540px] h-[340px] rounded-2xl border-2 border-[#12263d] overflow-hidden bg-white shadow-sm break-inside-avoid">
              <div className="bg-[#12263d] text-white px-5 py-3 flex items-center justify-between">
                <p className="text-sm font-bold">{schoolName}</p>
                <p className="text-[8px] opacity-80 tracking-widest uppercase">{t("print.idCardTitle")}</p>
              </div>
              <div className="px-5 py-4 flex gap-5 items-start">
                {c.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.photo_url} alt="" className="size-24 rounded-xl object-cover border border-[#bcd2e5] shrink-0" />
                ) : (
                  <div className="size-24 rounded-xl bg-[#dce8f2] border border-[#bcd2e5] flex items-center justify-center text-2xl font-semibold text-[#5d8bb1] shrink-0">
                    {c.first_name[0]}
                    {c.last_name[0]}
                  </div>
                )}
                <div className="grow space-y-1.5 text-sm min-w-0">
                  <p className="text-base font-semibold leading-tight">
                    {c.first_name} {c.last_name}
                  </p>
                  {c.name_ar && <p dir="rtl" className="text-xs text-[#4a5a6e]">{c.name_ar}</p>}
                  <p className="text-[11px] text-[#4a5a6e] font-mono">{c.student_no}</p>
                  <p className="text-[11px] text-[#4a5a6e]">
                    {t("students.class")}: {klass.name} · {klass.year_name ?? ""}
                  </p>
                </div>
                <div className="shrink-0">
                  <div className="w-[92px]" dangerouslySetInnerHTML={{ __html: c.qrSvg }} />
                </div>
              </div>
              <div className="px-5 pb-3 border-t border-dashed border-[#dce8f2] pt-2 text-[8px] text-[#8b98a9] flex justify-between">
                <span>{t("common.generatedAt", { date: schoolToday(SID) })}</span>
                <span>{t("print.poweredBy")}</span>
              </div>
            </div>
          ))}
        </div>

        {withoutQr.length > 0 && (
          <div className="mt-6 border border-dashed border-[#bcd2e5] rounded-xl px-4 py-3">
            <p className="text-xs text-[#8b98a9]">
              {t("qr.missingStudents", { n: withoutQr.length })}:{" "}
              {withoutQr.map((w) => `${w.first_name} ${w.last_name}`).join(" · ")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
