import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { get } from "@/lib/db";
import { getLang, getDict, translate } from "@/lib/i18n";
import { getSettings } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";
import { activationUrl, publicOrigin } from "@/lib/accounts";

/**
 * Printable QR activation card (Phase 4). The QR encodes ONLY the one-time
 * activation URL — no passwords, no personal student data, ever.
 */
export default async function ActivationCardPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  const SID = schoolIdOf(user);
  const { id } = await params;
  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const canManage = user.role === "super_admin" || user.role === "admin";
  if (!canManage) notFound();

  const inv = get<{ id: number; token: string; kind: string; status: string; expires_at: string; username: string; full_name: string; role: string }>(
    `SELECT i.id, i.token, i.kind, i.status, i.expires_at, u.username, u.full_name, u.role
     FROM invitations i JOIN users u ON u.id = i.user_id
     WHERE i.user_id = ? AND i.status = 'pending' AND i.school_id = ? ORDER BY i.id DESC LIMIT 1`,
    [Number(id) || 0, SID]
  );
  if (!inv) notFound();

  const hdrs = await headers();
  const url = activationUrl(inv.token, publicOrigin(hdrs));

  const s = getSettings(SID);
  const schoolName = lang === "ar" ? s.school_name_ar : lang === "fr" ? s.school_name_fr : s.school_name_en;
  const qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" });

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("activation.cardTitle")} schoolId={SID} />
      <div className="mt-6 max-w-sm mx-auto border-2 border-dashed border-navy-300 rounded-2xl p-6 text-center">
        <p className="text-[11px] font-semibold tracking-wide text-teal-700 uppercase">{t("activation.cardLabel")}</p>
        <h2 className="mt-1 text-lg font-bold text-navy-900">{inv.full_name}</h2>
        <p className="text-xs text-navy-500 font-mono" dir="ltr">{inv.username}</p>
        <div className="my-4 grid place-items-center" dangerouslySetInnerHTML={{ __html: qrSvg }} />
        <p className="text-[10px] text-navy-400 break-all" dir="ltr">{url}</p>
        <p className="mt-3 text-[11px] text-navy-600">{t("activation.expires")}: {inv.expires_at.slice(0, 10)}</p>
        <p className="mt-2 text-[10px] text-navy-400">{t("activation.noSecrets")}</p>
      </div>
      <PrintTrigger label={t("common.print")} />
    </div>
  );
}
