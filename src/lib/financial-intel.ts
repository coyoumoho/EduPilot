import { all, get, run, tx } from "./db";
import { schoolToday } from "./settings";

/**
 * Financial intelligence engine — actuals, aging, behavior and an EXPLICIT,
 * clearly-labeled forecast. Design rules:
 * - Actual data (payments, expenses, invoices) is read ONLY from real recorded
 *   rows; nothing is fabricated.
 * - Forecast is always labeled estimated: it uses a weighted moving average of
 *   recorded payments plus an aging-weighted expectation of collecting part of
 *   the outstanding balance, and returns its assumptions and confidence.
 * - Every derived number is computed here (server-side) and rounded once.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface FinanceFilters {
  yearId: number;
  classId?: number | null;
  studentId?: number | null;
  /** Tenant: the school whose rows are aggregated. Default 1 (legacy single school). */
  schoolId?: number;
}

export interface AgingBucket {
  key: "current" | "1-30" | "31-60" | "61-90" | "90+";
  total: number;
  count: number;
}

export interface StudentFinanceRow {
  student_id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  class_name: string | null;
  invoiced: number;
  paid: number;
  outstanding: number;
  last_payment_date: string | null;
  last_payment_amount: number | null;
}

export interface MonthlyPoint {
  m: string; // YYYY-MM
  income: number; // actual payments received
  expenses: number; // actual expenses
  invoiced: number; // actual invoices issued
  net: number;
}

export interface ForecastPoint {
  m: string;
  baseline: number; // estimated from historical payments
  expectedCollection: number; // estimated from outstanding balance
  total: number;
  estimated: true; // ALWAYS estimated — never present as confirmed income
}

export interface PaymentBehavior {
  onTimeRate: number; // % of payments made on/before due date
  avgDaysLate: number;
  paymentsAnalyzed: number;
  perMonth: { m: string; onTime: number; late: number; onTimeRate: number }[];
}

export interface ForecastMeta {
  method: string;
  assumptions: string[];
  historyMonths: number;
  historyCoverage: number; // 0-100: % of the last 6 months with recorded payments
  confidence: "low" | "medium" | "high";
  confidenceReason: string;
}

export interface FinanceAnalysis {
  yearId: number;
  yearName: string;
  from: string;
  to: string;
  generatedAt: string;
  totals: {
    invoiced: number;
    paid: number;
    outstanding: number;
    overdue: number;
    expenses: number;
    netResult: number;
    collectionRate: number;
  };
  aging: AgingBucket[];
  monthly: MonthlyPoint[];
  topOutstanding: StudentFinanceRow[];
  behavior: PaymentBehavior;
  expenseByCategory: { category: string; total: number }[];
  forecast: ForecastPoint[];
  forecastMeta: ForecastMeta;
}

function addMonths(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthOf(date: string | null): string | null {
  return date ? date.slice(0, 7) : null;
}
function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 864e5);
}

/** Full school-level analysis. All values are ACTUAL unless under `forecast`.
 * Tenant: `f.schoolId` (default 1) — every aggregate only counts that school's
 * invoices, payments and expenses. */
export function computeFinanceAnalysis(f: FinanceFilters): FinanceAnalysis {
  const schoolId = f.schoolId ?? 1;
  const year = get<{ id: number; name: string; start_date: string; end_date: string }>(
    "SELECT id, name, start_date, end_date FROM academic_years WHERE id = ? AND school_id = ?",
    [f.yearId, schoolId]
  );
  const today = schoolToday(schoolId);
  const from = year?.start_date ?? `${today.slice(0, 4)}-01-01`;
  const to = year?.end_date ?? `${today.slice(0, 4)}-12-31`;
  const now = today > to ? to : today;

  const classFilter = f.classId ? ` AND s.class_id = ${Number(f.classId)} ` : "";
  const studentFilter = f.studentId ? ` AND s.id = ${Number(f.studentId)} ` : "";

  // ---- totals from real rows (session school only) ----
  const invoiced = num(
    get<{ v: number }>(
      `SELECT COALESCE(SUM(it.amount), 0) v FROM invoice_items it
       JOIN invoices i ON i.id = it.invoice_id JOIN students s ON s.id = i.student_id
       WHERE i.academic_year_id = ? AND i.status != 'void'${classFilter}${studentFilter} AND i.school_id = ?`,
      [f.yearId, schoolId]
    )?.v
  );
  const paid = num(
    get<{ v: number }>(
      `SELECT COALESCE(SUM(pa.amount), 0) v FROM payment_allocations pa
       JOIN invoices i ON i.id = pa.invoice_id JOIN students s ON s.id = i.student_id
       WHERE i.academic_year_id = ? AND i.status != 'void'${classFilter}${studentFilter} AND i.school_id = ?`,
      [f.yearId, schoolId]
    )?.v
  );
  const expenses = num(
    get<{ v: number }>(
      "SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE expense_date BETWEEN ? AND ? AND school_id = ?",
      [from, to, schoolId]
    )?.v
  );

  // ---- outstanding + aging from open invoices (session school only) ----
  const openInvoices = all<{ id: number; student_id: number; due_date: string | null; total: number; paid: number }>(
    `SELECT i.id, i.student_id, i.due_date,
       ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
       ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
     FROM invoices i JOIN students s ON s.id = i.student_id
     WHERE i.academic_year_id = ? AND i.status IN ('unpaid','partial')${classFilter}${studentFilter} AND i.school_id = ?`,
    [f.yearId, schoolId]
  );

  const buckets: AgingBucket[] = [
    { key: "current", total: 0, count: 0 },
    { key: "1-30", total: 0, count: 0 },
    { key: "31-60", total: 0, count: 0 },
    { key: "61-90", total: 0, count: 0 },
    { key: "90+", total: 0, count: 0 },
  ];
  let outstanding = 0;
  let overdue = 0;
  for (const inv of openInvoices) {
    const bal = Math.max(num(inv.total) - num(inv.paid), 0);
    if (bal <= 0) continue;
    outstanding = r2(outstanding + bal);
    if (inv.due_date && inv.due_date < today) {
      overdue = r2(overdue + bal);
      const d = daysBetween(inv.due_date, today);
      const idx = d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4;
      buckets[idx].total = r2(buckets[idx].total + bal);
      buckets[idx].count++;
    } else {
      buckets[0].total = r2(buckets[0].total + bal);
      buckets[0].count++;
    }
  }

  // ---- monthly actual series (year start → now) ----
  const monthly: MonthlyPoint[] = [];
  let m = monthOf(from) ?? "";
  const endM = monthOf(now) ?? "";
  while (m <= endM) {
    const income = num(
      get<{ v: number }>(
        `SELECT COALESCE(SUM(p.amount), 0) v FROM payments p JOIN students s ON s.id = p.student_id
         WHERE strftime('%Y-%m', p.payment_date) = ?${classFilter}${studentFilter} AND p.school_id = ?`,
        [m, schoolId]
      )?.v
    );
    const exp = num(
      get<{ v: number }>(
        "SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE strftime('%Y-%m', expense_date) = ? AND school_id = ?",
        [m, schoolId]
      )?.v
    );
    const invd = num(
      get<{ v: number }>(
        `SELECT COALESCE(SUM((SELECT COALESCE(SUM(it.amount),0) FROM invoice_items it WHERE it.invoice_id = i.id)), 0) v
         FROM invoices i JOIN students s ON s.id = i.student_id
         WHERE i.academic_year_id = ? AND strftime('%Y-%m', i.issue_date) = ? AND i.status != 'void'${classFilter}${studentFilter} AND i.school_id = ?`,
        [f.yearId, m, schoolId]
      )?.v
    );
    monthly.push({ m, income: r2(income), expenses: r2(exp), invoiced: r2(invd), net: r2(income - exp) });
    m = addMonths(m, 1);
  }

  // ---- per-student outstanding (top 25, session school only) ----
  // bind order: CTE invoices → last-payment subqueries → outer students
  const topOutstanding = all<StudentFinanceRow>(
    `WITH inv AS (
       SELECT i.student_id, i.id,
         (SELECT COALESCE(SUM(it.amount),0) FROM invoice_items it WHERE it.invoice_id = i.id) total,
         (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa WHERE pa.invoice_id = i.id) paid
       FROM invoices i
       WHERE i.academic_year_id = ? AND i.status != 'void' AND i.school_id = ?
     ), per AS (
       SELECT student_id, SUM(total) invoiced, SUM(paid) paid, SUM(max(total - paid, 0)) outstanding
       FROM inv GROUP BY student_id
     )
     SELECT s.id student_id, s.student_no, s.first_name, s.last_name, c.name class_name,
       ROUND(COALESCE(per.invoiced, 0), 2) invoiced,
       ROUND(COALESCE(per.paid, 0), 2) paid,
       ROUND(COALESCE(per.outstanding, 0), 2) outstanding,
       (SELECT p.payment_date FROM payments p WHERE p.student_id = s.id AND p.school_id = ? ORDER BY p.payment_date DESC, p.id DESC LIMIT 1) last_payment_date,
       (SELECT p.amount FROM payments p WHERE p.student_id = s.id AND p.school_id = ? ORDER BY p.payment_date DESC, p.id DESC LIMIT 1) last_payment_amount
     FROM students s
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN per ON per.student_id = s.id
     WHERE s.status = 'active'${classFilter}${studentFilter} AND s.school_id = ?
     ORDER BY outstanding DESC, s.last_name LIMIT 25`,
    [f.yearId, schoolId, schoolId, schoolId, schoolId]
  );

  // ---- payment behavior (on-time analysis from allocations, session school only) ----
  const allocations = all<{ payment_date: string; due_date: string | null; amount: number }>(
    `SELECT p.payment_date, i.due_date, pa.amount
     FROM payment_allocations pa
     JOIN payments p ON p.id = pa.payment_id
     JOIN invoices i ON i.id = pa.invoice_id
     JOIN students s ON s.id = i.student_id
     WHERE i.academic_year_id = ? AND i.due_date IS NOT NULL${classFilter}${studentFilter} AND i.school_id = ? AND p.school_id = ?`,
    [f.yearId, schoolId, schoolId]
  );
  let onTime = 0;
  let lateSum = 0;
  const byMonth: Record<string, { onTime: number; late: number }> = {};
  for (const a of allocations) {
    const key = monthOf(a.payment_date) ?? "";
    byMonth[key] = byMonth[key] ?? { onTime: 0, late: 0 };
    if (a.payment_date <= a.due_date!) {
      onTime++;
      byMonth[key].onTime++;
    } else {
      lateSum += daysBetween(a.due_date!, a.payment_date);
      byMonth[key].late++;
    }
  }
  const behavior: PaymentBehavior = {
    onTimeRate: allocations.length ? r2((onTime / allocations.length) * 100) : 0,
    avgDaysLate: allocations.length ? r2(lateSum / Math.max(allocations.length - onTime, 1)) : 0,
    paymentsAnalyzed: allocations.length,
    perMonth: Object.entries(byMonth)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m2, v]) => ({
        m: m2,
        ...v,
        onTimeRate: v.onTime + v.late ? r2((v.onTime / (v.onTime + v.late)) * 100) : 0,
      })),
  };

  // ---- expenses by category (session school only) ----
  const expenseByCategory = all<{ category: string; total: number }>(
    `SELECT category, COALESCE(SUM(amount), 0) total FROM expenses
     WHERE expense_date BETWEEN ? AND ? AND school_id = ? GROUP BY category ORDER BY total DESC`,
    [from, to, schoolId]
  ).map((e) => ({ category: e.category, total: r2(e.total) }));

  // ---- forecast: clearly estimated, assumptions explicit ----
  const hist = monthly.slice(-6);
  const historyMonths = monthly.length;
  const monthsWithData = hist.filter((x) => x.income > 0).length;
  const historyCoverage = hist.length ? monthsWithData / hist.length : 0;
  const avgIncome = hist.length ? hist.reduce((s, x) => s + x.income, 0) / hist.length : 0;
  const variance = hist.length ? hist.reduce((s, x) => s + (x.income - avgIncome) ** 2, 0) / hist.length : 0;
  const cv = avgIncome > 0 ? Math.sqrt(variance) / avgIncome : 1;

  const collectionRate = invoiced > 0 ? paid / invoiced : 0;
  // Aging-weighted expectation: older buckets are expected to be collected with
  // lower probability — the weights are the ASSUMPTION, stated in forecastMeta.
  const expectedCollection =
    (buckets[1].total * 0.7 + buckets[2].total * 0.45 + buckets[3].total * 0.25 + buckets[4].total * 0.1) *
    (collectionRate > 0 ? Math.min(collectionRate, 1) : 0.6);
  const COLLECTION_WEIGHTS = [0.3, 0.25, 0.2, 0.15, 0.06, 0.04]; // sums to 1.0

  const forecast: ForecastPoint[] = [];
  let fm = addMonths(monthOf(now) ?? "", 1);
  for (let i = 0; i < 6; i++) {
    const baseline = r2(avgIncome * (1 - i * 0.02)); // slight decay assumption
    const share = r2(expectedCollection * COLLECTION_WEIGHTS[i]);
    forecast.push({ m: fm, baseline, expectedCollection: share, total: r2(baseline + share), estimated: true });
    fm = addMonths(fm, 1);
  }

  const confidence: ForecastMeta["confidence"] =
    historyMonths >= 6 && historyCoverage >= 0.7
      ? "high"
      : historyMonths >= 3 && historyCoverage >= 0.4
        ? "medium"
        : "low";
  const forecastMeta: ForecastMeta = {
    method: "weighted",
    assumptions: [
      `baseline = average of the last ${hist.length} months of recorded payments (slight 2%/month decay)`,
      `expected collection = aging-weighted share of the outstanding balance (70/45/25/10% by bucket) scaled by the observed collection rate (${r2(collectionRate * 100)}%)`,
      "expense forecasts are NOT estimated; only income is forecast",
    ],
    historyMonths,
    historyCoverage: r2(historyCoverage * 100) / 100,
    confidence,
    confidenceReason: `${monthsWithData} of the last ${hist.length} months contain recorded payments; income variability (CV) = ${r2(cv * 100)}%`,
  };

  return {
    yearId: f.yearId,
    yearName: year?.name ?? "",
    from,
    to,
    generatedAt: new Date().toISOString(),
    totals: {
      invoiced: r2(invoiced),
      paid: r2(paid),
      outstanding: r2(outstanding),
      overdue: r2(overdue),
      expenses: r2(expenses),
      netResult: r2(paid - expenses),
      collectionRate: invoiced > 0 ? r2((paid / invoiced) * 100) : 0,
    },
    aging: buckets,
    monthly,
    topOutstanding,
    behavior,
    expenseByCategory,
    forecast,
    forecastMeta,
  };
}

// ------------------------------------------------------------------ alerts

export interface FinancialAlertRow {
  id: number;
  kind: string;
  severity: "info" | "warning" | "critical";
  student_id: number | null;
  title: string;
  message: string;
  amount: number | null;
  period: string | null;
  status: string;
  computed_at: string;
}

/**
 * Recompute financial alerts for a year and persist them idempotently
 * (dedup_key UNIQUE). Dismissed alerts stay dismissed; alerts that no longer
 * apply and are not dismissed are removed. Returns the active list.
 * Tenant: `schoolId` (default 1) — alerts belong to that school's academic year.
 */
export function refreshFinancialAlerts(yearId: number, schoolId: number = 1): FinancialAlertRow[] {
  const analysis = computeFinanceAnalysis({ yearId, schoolId });
  const today = schoolToday(schoolId);
  const wanted: {
    dedup_key: string;
    kind: string;
    severity: "info" | "warning" | "critical";
    student_id: number | null;
    title: string;
    message: string;
    amount: number;
    period: string | null;
  }[] = [];

  // 1) per-student overdue (session school only)
  const overdueRows = all<{ student_id: number; first_name: string; last_name: string; class_name: string | null; n: number; oldest: number; bal: number }>(
    `SELECT s.id student_id, s.first_name, s.last_name, c.name class_name,
       COUNT(*) n,
       MAX(CAST(julianday(?) - julianday(i.due_date) AS INTEGER)) oldest,
       ROUND(SUM(max(
         (SELECT COALESCE(SUM(it.amount),0) FROM invoice_items it WHERE it.invoice_id = i.id)
         - (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 0)), 2) bal
     FROM invoices i JOIN students s ON s.id = i.student_id LEFT JOIN classes c ON c.id = s.class_id
     WHERE i.academic_year_id = ? AND i.status IN ('unpaid','partial') AND i.due_date < ? AND i.school_id = ?
     GROUP BY s.id HAVING bal > 0 ORDER BY bal DESC LIMIT 50`,
    [today, yearId, today, schoolId]
  );
  for (const r of overdueRows) {
    wanted.push({
      dedup_key: `overdue:${yearId}:${r.student_id}`,
      kind: "overdue",
      severity: r.oldest > 30 ? "critical" : "warning",
      student_id: r.student_id,
      title: `${r.first_name} ${r.last_name} (${r.class_name ?? "—"})`,
      message: `${r.n} overdue invoice(s), oldest ${Math.floor(r.oldest)} days, balance ${r.bal}`,
      amount: r.bal,
      period: today.slice(0, 7),
    });
  }

  // 2) month-over-month unusual changes (income / expenses)
  const hist = analysis.monthly.slice(-4);
  for (let i = 1; i < hist.length; i++) {
    const prev = hist[i - 1];
    const cur = hist[i];
    for (const [dim, kind] of [
      ["income", "unusual_income_change"],
      ["expenses", "unusual_expense_change"],
    ] as const) {
      const p = prev[dim];
      const c = cur[dim];
      if (p > 0) {
        const change = (c - p) / p;
        if (Math.abs(change) >= 0.3) {
          wanted.push({
            dedup_key: `${kind}:${yearId}:${cur.m}`,
            kind,
            severity: Math.abs(change) >= 0.5 ? "critical" : "warning",
            student_id: null,
            title: `${dim} ${cur.m}`,
            message: `${change > 0 ? "+" : ""}${Math.round(change * 100)}% vs ${prev.m} (${r2(p)} → ${r2(c)})`,
            amount: r2(c),
            period: cur.m,
          });
        }
      }
    }
  }

  tx(() => {
    for (const w of wanted) {
      run(
        `INSERT INTO financial_alerts (academic_year_id, kind, severity, student_id, ref_type, ref_id, title, message, amount, period, dedup_key, computed_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
         ON CONFLICT(dedup_key) DO UPDATE SET
           severity = excluded.severity, title = excluded.title, message = excluded.message,
           amount = excluded.amount, computed_at = excluded.computed_at`,
        [yearId, w.kind, w.severity, w.student_id, null, null, w.title, w.message, w.amount, w.period, w.dedup_key]
      );
    }
    const keys = wanted.map((w) => `'${w.dedup_key}'`).join(",") || "''";
    run(
      `DELETE FROM financial_alerts WHERE academic_year_id = ? AND status = 'active' AND dedup_key NOT IN (${keys})`,
      [yearId]
    );
  });

  return all<FinancialAlertRow>(
    "SELECT id, kind, severity, student_id, title, message, amount, period, status, computed_at FROM financial_alerts WHERE academic_year_id = ? AND status = 'active' ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, amount DESC LIMIT 100",
    [yearId]
  );
}
