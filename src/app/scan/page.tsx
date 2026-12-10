import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { all } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId } from "@/lib/settings";
import { QrScanner } from "@/components/qr/qr-scanner";

/**
 * QR attendance scanner — works for teachers (own classes) and administration.
 * The scanner caches the class roster for offline validation and queues
 * confirmed attendance through the offline outbox.
 */
export default async function ScanPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role === "parent") redirect("/parent/dashboard");
  const SID = schoolIdOf(user);

  const yearId = currentAcademicYearId(SID) ?? -1;
  let classes: { id: number; name: string }[];
  if (user.role === "teacher") {
    const ids = teacherClassIds(user, yearId);
    classes =
      ids.length && ids[0] !== -1
        ? all<{ id: number; name: string }>(
            `SELECT c.id, c.name FROM classes c WHERE c.id IN (${ids.join(",")}) AND c.academic_year_id = ? AND c.school_id = ? ORDER BY c.name`,
            [yearId, SID]
          )
        : [];
  } else {
    classes = all<{ id: number; name: string }>(
      "SELECT id, name FROM classes WHERE academic_year_id = ? AND archived = 0 AND school_id = ? ORDER BY name",
      [yearId, SID]
    );
  }

  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  return (
    <div className="animate-slideup">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h1 className="text-lg font-semibold text-navy-900 font-display">{t("qr.scanTitle")}</h1>
          <p className="text-xs text-navy-400 mt-0.5">{t("qr.scanSubtitle")}</p>
        </div>
      </div>
      {classes.length ? (
        <QrScanner classes={classes} />
      ) : (
        <div className="bg-white rounded-2xl border border-[var(--color-line)] p-8 text-center text-sm text-navy-400">
          {t("common.noData")}
        </div>
      )}
    </div>
  );
}
