import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * GET /api/finance/summary?month=YYYY-MM&year_id= — finance overview aggregates.
 * Perm: finance.reports. Tenant: aggregates ONLY the session school's rows
 * (payments, expenses, invoices, classes and students of that school).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "finance.reports");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;
  const yearId = Number(p.get("year_id")) || currentAcademicYearId(SID) || -1;
  const month = p.get("month") && MONTH_RE.test(p.get("month") ?? "") ? (p.get("month") as string) : schoolToday(SID).slice(0, 7);

  // tenant: a client-chosen year must belong to the session school, otherwise
  // it is treated as unknown (name/dates are never leaked across schools)
  const year = get<{ name: string; start_date: string; end_date: string }>(
    "SELECT name, start_date, end_date FROM academic_years WHERE id = ? AND school_id = ?",
    [yearId, SID]
  );
  const start = year?.start_date ?? "0000-01-01";
  const end = year?.end_date ?? "9999-12-31";

  // ---- year totals (session school only) ----
  const income = num(
    get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM payments WHERE payment_date BETWEEN ? AND ? AND school_id = ?", [start, end, SID])?.v
  );
  const expenses = num(
    get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE expense_date BETWEEN ? AND ? AND school_id = ?", [start, end, SID])?.v
  );
  const monthIncome = num(
    get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM payments WHERE strftime('%Y-%m', payment_date) = ? AND school_id = ?", [month, SID])?.v
  );
  const monthExpenses = num(
    get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE strftime('%Y-%m', expense_date) = ? AND school_id = ?", [month, SID])?.v
  );

  const invoiced = num(
    get<{ v: number }>(
      `SELECT COALESCE(SUM(it.amount), 0) v FROM invoice_items it
       JOIN invoices i ON i.id = it.invoice_id
       WHERE i.academic_year_id = ? AND i.status != 'void' AND i.school_id = ?`,
      [yearId, SID]
    )?.v
  );
  const paid = num(
    get<{ v: number }>(
      `SELECT COALESCE(SUM(pa.amount), 0) v FROM payment_allocations pa
       JOIN invoices i ON i.id = pa.invoice_id
       WHERE i.academic_year_id = ? AND i.status != 'void' AND i.school_id = ?`,
      [yearId, SID]
    )?.v
  );
  const outstanding = num(
    get<{ v: number }>(
      `SELECT COALESCE(SUM(x.total - x.paid), 0) v FROM (
         SELECT i.id,
           ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
           ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
         FROM invoices i
         WHERE i.academic_year_id = ? AND i.status IN ('unpaid','partial') AND i.school_id = ?
       ) x`,
      [yearId, SID]
    )?.v
  );
  const collectionRate = invoiced > 0 ? r2((paid / invoiced) * 100) : 0;

  // ---- cash flow: last 6 months ending at `month` (session school only) ----
  const [yy, mm] = month.split("-").map(Number);
  const keys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(yy, mm - 1 - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const cashFlow = keys.map((m) => ({
    m,
    income: num(get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM payments WHERE strftime('%Y-%m', payment_date) = ? AND school_id = ?", [m, SID])?.v),
    expenses: num(get<{ v: number }>("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE strftime('%Y-%m', expense_date) = ? AND school_id = ?", [m, SID])?.v),
  }));

  // ---- expense distribution by category (year, session school only) ----
  const expenseDistribution = all<{ category: string; total: number }>(
    `SELECT category, COALESCE(SUM(amount), 0) total FROM expenses
     WHERE expense_date BETWEEN ? AND ? AND school_id = ?
     GROUP BY category ORDER BY total DESC`,
    [start, end, SID]
  );

  // ---- per-class outstanding (current year classes of the session school) ----
  const classOutstanding = all<{ class_name: string; students: number; open_invoices: number; outstanding: number }>(
    `SELECT c.name class_name,
       COUNT(DISTINCT s.id) students,
       COUNT(x.id) open_invoices,
       COALESCE(ROUND(SUM(x.total - x.paid), 2), 0) outstanding
     FROM classes c
     LEFT JOIN students s ON s.class_id = c.id AND s.status = 'active' AND s.school_id = ?
     LEFT JOIN (
       SELECT i.id, i.student_id,
         ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
         ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
       FROM invoices i
       WHERE i.academic_year_id = ? AND i.status IN ('unpaid','partial') AND i.school_id = ?
     ) x ON x.student_id = s.id
     WHERE c.academic_year_id = ? AND c.archived = 0 AND c.school_id = ?
     GROUP BY c.id ORDER BY outstanding DESC, c.name`,
    [SID, yearId, SID, yearId, SID]
  );

  return ok({
    month,
    yearId,
    yearName: year?.name ?? null,
    income: r2(income),
    expenses: r2(expenses),
    netResult: r2(income - expenses),
    monthIncome: r2(monthIncome),
    monthExpenses: r2(monthExpenses),
    invoiced: r2(invoiced),
    paid: r2(paid),
    outstanding: r2(outstanding),
    collectionRate,
    cashFlow: cashFlow.map((c) => ({ ...c, income: r2(c.income), expenses: r2(c.expenses) })),
    expenseDistribution: expenseDistribution.map((e) => ({ ...e, total: r2(e.total) })),
    classOutstanding,
  });
}
