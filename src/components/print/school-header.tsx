import { getSettings, DEFAULT_SCHOOL_ID } from "@/lib/settings";

/** School letterhead for all printed documents (RTL-aware).
 * `schoolId` comes from the calling print page (session school); defaults to
 * the bootstrap school for unscoped callers. */
export function PrintSchoolHeader({
  lang,
  title,
  schoolId = DEFAULT_SCHOOL_ID,
}: {
  lang: "ar" | "fr" | "en";
  title: string;
  schoolId?: number;
}) {
  const s = getSettings(schoolId);
  const name = lang === "ar" ? s.school_name_ar : lang === "fr" ? s.school_name_fr : s.school_name_en;
  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="border-b-2 border-[#12263d] pb-3 mb-4 flex items-start justify-between gap-4">
      <div>
        <p className="text-lg font-bold text-[#12263d] leading-snug">{name}</p>
        {(s.address || s.phone || s.email) && (
          <p className="text-[11px] text-[#4a5a6e] leading-relaxed mt-0.5">
            {[s.address, s.phone, s.email].filter(Boolean).join(" · ")}
          </p>
        )}
      </div>
      <div className="text-end">
        {s.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.logo} alt="" className="h-12 w-auto mb-1 ms-auto" />
        ) : null}
        <p className="text-sm font-semibold tracking-wide text-[#12263d] uppercase">{title}</p>
      </div>
    </div>
  );
}
