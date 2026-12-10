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

const STATUS_KEY: Record<string, string> = {
  unpaid: "inv.unpaid", partial: "inv.partial", paid: "inv.paid", void: "inv.void", draft: "inv.draft",
};

/** Printable invoice — school letterhead, billed-to student, items and totals. */
export default async function InvoicePrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  // finance staff only
  if (!can(user, "finance.reports") && !can(user, "payments.manage")) notFound();
  const SID = schoolIdOf(user);
  const { id } = await params;

  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const invoice = get<{
    id: number; invoice_no: string; period: string | null; issue_date: string; due_date: string | null;
    status: string; notes: string | null;
    first_name: string; last_name: string; name_ar: string | null; student_no: string; class_name: string | null;
    total: number; paid: number;
  }>(
    `SELECT i.id, i.invoice_no, i.period, i.issue_date, i.due_date, i.status, i.notes,
       s.first_name, s.last_name, s.name_ar, s.student_no, c.name class_name,
       ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
       ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
     FROM invoices i
     JOIN students s ON s.id = i.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE i.id = ? AND i.school_id = ?`,
    [Number(id), SID]
  );
  if (!invoice) notFound();

  const items = all<{ label: string; amount: number }>(
    "SELECT label, amount FROM invoice_items WHERE invoice_id = ? ORDER BY id",
    [Number(id)]
  );

  const settings = getSettings(SID);
  const money = (n: number | null | undefined) =>
    `${new Intl.NumberFormat(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n ?? 0))} ${settings.currency_symbol || settings.currency}`;
  const remaining = Math.round((Number(invoice.total) - Number(invoice.paid)) * 100) / 100;

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.invoiceTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      {/* invoice meta */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] mb-5">
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.invoiceNo")}</p>
          <p className="font-mono font-semibold">{invoice.invoice_no}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.period")}</p>
          <p className="tabular-nums">{invoice.period ?? "—"}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.issueDate")}</p>
          <p className="tabular-nums">{invoice.issue_date}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.dueDate")}</p>
          <p className="tabular-nums">{invoice.due_date ?? "—"}</p>
        </div>
      </div>

      {/* billed to */}
      <div className="flex items-start justify-between gap-4 border-y border-[#dce8f2] py-3 mb-4">
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("print.billedTo")}</p>
          <p className="text-sm font-semibold">
            {invoice.last_name}, {invoice.first_name}
            {invoice.name_ar ? <span dir="rtl" className="ms-2 text-[#4a5a6e]">{invoice.name_ar}</span> : null}
          </p>
          <p className="text-[11px] text-[#4a5a6e] font-mono">
            {t("students.studentNo")}: {invoice.student_no} · {t("students.class")}: {invoice.class_name ?? "—"}
          </p>
        </div>
        <div className="text-end">
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.status")}</p>
          <p className="text-sm font-semibold">{t(STATUS_KEY[invoice.status] ?? "common.status")}</p>
        </div>
      </div>

      {/* items */}
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-[#f6f8fb] text-[11px] text-[#4a5a6e]">
            <th className="text-start py-2 ps-3 pe-2 w-8 font-medium">#</th>
            <th className="text-start py-2 px-2 font-medium">{t("inv.items")}</th>
            <th className="text-end py-2 ps-2 pe-3 font-medium w-32">{t("common.amount")}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i} className="border-b border-[#dce8f2]">
              <td className="py-2 ps-3 pe-2 text-[11px] text-[#8b98a9] tabular-nums">{i + 1}</td>
              <td className="py-2 px-2">{it.label}</td>
              <td className="py-2 ps-2 pe-3 text-end tabular-nums">{money(it.amount)}</td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr><td colSpan={3} className="py-3 text-center text-[#8b98a9]">—</td></tr>
          )}
        </tbody>
      </table>

      {/* totals */}
      <div className="mt-4 ms-auto w-full sm:w-72 text-sm">
        <div className="flex justify-between py-1.5 border-b border-[#dce8f2]">
          <span className="text-[#4a5a6e]">{t("inv.total")}</span>
          <span className="tabular-nums font-semibold">{money(invoice.total)}</span>
        </div>
        <div className="flex justify-between py-1.5 border-b border-[#dce8f2]">
          <span className="text-[#4a5a6e]">{t("inv.paidAmount")}</span>
          <span className="tabular-nums text-[#0d8570]">{money(invoice.paid)}</span>
        </div>
        <div className="flex justify-between py-1.5 border-b-2 border-[#12263d]">
          <span className="font-semibold">{t("inv.remaining")}</span>
          <span className="tabular-nums font-bold">{money(remaining)}</span>
        </div>
      </div>

      {invoice.notes && <p className="mt-4 text-[11px] text-[#4a5a6e] leading-relaxed">{invoice.notes}</p>}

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
