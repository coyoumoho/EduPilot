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

interface InvoiceLine {
  id: number;
  invoice_no: string;
  period: string | null;
  issue_date: string;
  status: string;
  total: number;
  paid: number;
}

interface PaymentLine {
  id: number;
  receipt_no: string;
  amount: number;
  method: string;
  payment_date: string;
  reference: string | null;
}

const METHOD_KEY: Record<string, string> = {
  cash: "pay.cash", cheque: "pay.cheque", transfer: "pay.transfer", card: "pay.card", other: "pay.otherMethod",
};

/** Printable student financial statement — outstanding summary + ledger. */
export default async function StatementPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) redirect("/login");
  // finance staff only
  if (!can(user, "finance.reports") && !can(user, "payments.manage")) notFound();
  const SID = schoolIdOf(user);
  const { id } = await params;
  const studentId = Number(id);

  const jar = await cookies();
  const lang = getLang(jar.get("edupilot_lang")?.value);
  const t = (k: string, vars?: Record<string, string | number>) => translate(getDict(lang), k, vars);

  const student = get<{
    student_no: string; first_name: string; last_name: string; name_ar: string | null;
    class_name: string | null; level_name: string | null; enrollment_date: string;
  }>(
    `SELECT s.student_no, s.first_name, s.last_name, s.name_ar, s.enrollment_date, c.name class_name, gl.name level_name
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
     WHERE s.id = ? AND s.school_id = ?`,
    [studentId, SID]
  );
  if (!student) notFound();

  const invoices = all<InvoiceLine>(
    `SELECT i.id, i.invoice_no, i.period, i.issue_date, i.status,
       ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
       ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
     FROM invoices i
     WHERE i.student_id = ? AND i.status != 'draft' AND i.school_id = ?
     ORDER BY i.issue_date, i.id`,
    [studentId, SID]
  );
  const payments = all<PaymentLine>(
    `SELECT id, receipt_no, amount, method, payment_date, reference
     FROM payments WHERE student_id = ? AND school_id = ? ORDER BY payment_date, id`,
    [studentId, SID]
  );

  // ---- summary (open invoices only) ----
  const invoiced = invoices.filter((i) => i.status !== "void").reduce((a, i) => a + i.total, 0);
  const paid = invoices.filter((i) => i.status !== "void").reduce((a, i) => a + i.paid, 0);
  const outstanding = Math.round((invoiced - paid) * 100) / 100;

  // ---- chronological ledger with running balance ----
  type LedgerRow = {
    key: string; date: string; doc: string; kind: "invoice" | "payment"; detail: string;
    debit: number; credit: number;
  };
  const ledger: LedgerRow[] = [
    ...invoices.map((i) => ({
      key: `i${i.id}`,
      date: i.issue_date,
      doc: i.invoice_no,
      kind: "invoice" as const,
      detail: `${t("inv.period")}: ${i.period ?? "—"}${i.status === "void" ? ` · ${t("inv.void")}` : ""}`,
      debit: i.status === "void" ? 0 : i.total,
      credit: 0,
    })),
    ...payments.map((p) => ({
      key: `p${p.id}`,
      date: p.payment_date,
      doc: p.receipt_no,
      kind: "payment" as const,
      detail: `${t(METHOD_KEY[p.method] ?? "pay.otherMethod")}${p.reference ? ` · ${p.reference}` : ""}`,
      debit: 0,
      credit: p.amount,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.doc.localeCompare(b.doc));

  // running balance computed with a plain loop (server component, no render-scope capture)
  let balance = 0;
  const ledgerRows: (LedgerRow & { balance: number })[] = [];
  for (const r of ledger) {
    balance = Math.round((balance + r.debit - r.credit) * 100) / 100;
    ledgerRows.push({ ...r, balance });
  }

  const settings = getSettings(SID);
  const money = (n: number | null | undefined) =>
    `${new Intl.NumberFormat(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n ?? 0))} ${settings.currency_symbol || settings.currency}`;

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} className="text-[#12263d]">
      <PrintSchoolHeader lang={lang} title={t("print.statementTitle")} schoolId={SID} />
      <PrintTrigger label={t("common.print")} />

      {/* student identity */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px] mb-4">
        <div className="sm:col-span-2">
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("common.fullName")}</p>
          <p className="text-sm font-semibold">
            {student.last_name}, {student.first_name}
            {student.name_ar ? <span dir="rtl" className="ms-2 text-[#4a5a6e]">{student.name_ar}</span> : null}
          </p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("students.studentNo")}</p>
          <p className="font-mono">{student.student_no}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("students.class")}</p>
          <p>{student.class_name ?? "—"}</p>
        </div>
      </div>

      {/* outstanding summary */}
      <div className="grid grid-cols-3 border-y border-[#dce8f2] py-3 mb-4 text-sm">
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.total")}</p>
          <p className="font-semibold tabular-nums">{money(invoiced)}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("inv.paidAmount")}</p>
          <p className="font-semibold tabular-nums text-[#0d8570]">{money(paid)}</p>
        </div>
        <div>
          <p className="text-[9px] uppercase tracking-wide text-[#8b98a9]">{t("print.balance")}</p>
          <p className="font-semibold tabular-nums text-[#b45309]">{money(outstanding)}</p>
        </div>
      </div>

      {/* ledger */}
      <p className="text-[11px] text-[#8b98a9] mb-1.5">{t("print.since")} {student.enrollment_date}</p>
      <table className="w-full text-[12px] border-collapse">
        <thead>
          <tr className="bg-[#f6f8fb] text-[10px] text-[#4a5a6e] uppercase">
            <th className="text-start py-2 ps-3 pe-2 font-medium">{t("common.date")}</th>
            <th className="text-start py-2 px-2 font-medium">{t("fin.document")}</th>
            <th className="text-start py-2 px-2 font-medium">{t("common.description")}</th>
            <th className="text-end py-2 ps-2 font-medium w-28">{t("inv.total")}</th>
            <th className="text-end py-2 ps-2 font-medium w-28">{t("inv.paidAmount")}</th>
            <th className="text-end py-2 ps-2 pe-3 font-medium w-28">{t("print.balance")}</th>
          </tr>
        </thead>
        <tbody>
          {ledgerRows.map((r) => (
            <tr key={r.key} className="border-b border-[#dce8f2]">
              <td className="py-1.5 ps-3 pe-2 tabular-nums">{r.date}</td>
              <td className="py-1.5 px-2 font-mono">{r.doc}</td>
              <td className="py-1.5 px-2 text-[#4a5a6e]">{r.detail}</td>
              <td className="py-1.5 ps-2 text-end tabular-nums">{r.debit ? money(r.debit) : "—"}</td>
              <td className="py-1.5 ps-2 text-end tabular-nums text-[#0d8570]">{r.credit ? money(r.credit) : "—"}</td>
              <td className="py-1.5 ps-2 pe-3 text-end tabular-nums font-semibold">{money(r.balance)}</td>
            </tr>
          ))}
          {ledgerRows.length === 0 && (
            <tr><td colSpan={6} className="py-6 text-center text-[#8b98a9]">{t("common.noData")}</td></tr>
          )}
          <tr className="bg-[#f6f8fb] font-semibold">
            <td colSpan={3} className="py-2 ps-3">{t("common.total")}</td>
            <td className="py-2 ps-2 text-end tabular-nums">{money(ledgerRows.reduce((a, r) => a + r.debit, 0))}</td>
            <td className="py-2 ps-2 text-end tabular-nums">{money(ledgerRows.reduce((a, r) => a + r.credit, 0))}</td>
            <td className="py-2 ps-2 pe-3 text-end tabular-nums">{money(outstanding)}</td>
          </tr>
        </tbody>
      </table>

      <p className="mt-4 text-[10px] text-[#8b98a9] leading-relaxed">{t("inv.neverDeleteNote")}</p>

      <div className="mt-8 flex items-end justify-between">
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
