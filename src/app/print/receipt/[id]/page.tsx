import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { can } from "@/lib/permissions";
import { get, all } from "@/lib/db";
import { getLang, getDict, translate, localeOf } from "@/lib/i18n";
import { getSettings, schoolToday } from "@/lib/settings";
import { PrintSchoolHeader } from "@/components/print/school-header";
import { PrintTrigger } from "@/components/print/print-trigger";

const METHOD_KEY: Record<string, string> = {
  cash: "pay.cash", cheque: "pay.cheque", transfer: "pay.transfer", card: "pay.card", other: "pay.otherMethod",
};

/** Printable payment receipt — amount received, allocations and thanks note. */
export default async function ReceiptPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  // finance staff only
  if (!can(user, "finance.reports") && !can(user, "payments.manage")) notFound();
  const SID = schoolIdOf(user);
  const { id } = await params;

  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const payment = get<{
    id: number; receipt_no: string; amount: number; method: string; payment_date: string;
    reference: string | null; notes: string | null;
    first_name: string; last_name: string; name_ar: string | null; student_no: string; class_name: string | null;
  }>(
    `SELECT p.id, p.receipt_no, p.amount, p.method, p.payment_date, p.reference, p.notes,
       s.first_name, s.last_name, s.name_ar, s.student_no, c.name class_name
     FROM payments p
     JOIN students s ON s.id = p.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE p.id = ? AND p.school_id = ?`,
    [Number(id), SID]
  );
  if (!payment) notFound();

  const allocations = all<{ amount: number; invoice_no: string; period: string | null }>(
    `SELECT pa.amount, i.invoice_no, i.period
     FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id
     WHERE pa.payment_id = ? AND i.school_id = ? ORDER BY pa.id`,
    [Number(id), SID]
  );

  const settings = getSettings(SID);
  const money = (n: number | null | undefined) =>
    `${new Intl.NumberFormat(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n ?? 0))} ${settings.currency_symbol || settings.currency}`;

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.receiptTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      {/* receipt meta */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] mb-5">
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("pay.receiptNo")}</p>
          <p className="font-mono font-semibold">{payment.receipt_no}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("pay.paymentDate")}</p>
          <p className="tabular-nums">{payment.payment_date}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("pay.method")}</p>
          <p>{t(METHOD_KEY[payment.method] ?? "pay.otherMethod")}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("pay.reference")}</p>
          <p className="font-mono">{payment.reference ?? "—"}</p>
        </div>
      </div>

      {/* paid by */}
      <div className="border-y border-[#dce8f2] py-3 mb-4">
        <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("print.paidBy")}</p>
        <p className="text-sm font-semibold">
          {payment.last_name}, {payment.first_name}
          {payment.name_ar ? <span dir="rtl" className="ms-2 text-[#4a5a6e]">{payment.name_ar}</span> : null}
        </p>
        <p className="text-[11px] text-[#4a5a6e] font-mono">
          {t("students.studentNo")}: {payment.student_no} · {t("students.class")}: {payment.class_name ?? "—"}
        </p>
      </div>

      {/* amount received */}
      <div className="rounded-xl border-2 border-[#12263d] bg-[#f6f8fb] px-5 py-4 mb-4 flex items-center justify-between">
        <span className="text-sm font-semibold text-[#4a5a6e]">{t("print.amountReceived")}</span>
        <span className="text-2xl font-bold tabular-nums">{money(payment.amount)}</span>
      </div>

      {/* allocations */}
      {allocations.length > 0 && (
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-[#f6f8fb] text-[11px] text-[#4a5a6e]">
              <th className="text-start py-2 ps-3 pe-2 font-medium">{t("inv.invoiceNo")}</th>
              <th className="text-start py-2 px-2 font-medium">{t("inv.period")}</th>
              <th className="text-end py-2 ps-2 pe-3 font-medium w-32">{t("common.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {allocations.map((a, i) => (
              <tr key={i} className="border-b border-[#dce8f2]">
                <td className="py-2 ps-3 pe-2 font-mono">{a.invoice_no}</td>
                <td className="py-2 px-2 tabular-nums">{a.period ?? "—"}</td>
                <td className="py-2 ps-2 pe-3 text-end tabular-nums">{money(a.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="mt-6 text-sm font-semibold text-[#0d8570]">{t("pay.receivedWithThanks")}</p>
      {payment.notes && <p className="mt-2 text-[11px] text-[#4a5a6e] leading-relaxed">{payment.notes}</p>}

      <div className="mt-10 flex items-end justify-between">
        <p className="text-[10px] text-[#8b98a9]">
          {t("common.generatedAt", { date: schoolToday(SID) })} · {t("print.poweredBy")}
        </p>
        <div className="text-center">
          <div className="w-40 border-t border-[#8b98a9] pt-1 text-[10px] text-[#4a5a6e]">{t("print.signature")}</div>
        </div>
      </div>
    </div>
  );
}
