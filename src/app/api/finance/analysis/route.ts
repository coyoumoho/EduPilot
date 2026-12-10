import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { can, parentStudentIds } from "@/lib/permissions";
import { computeFinanceAnalysis, refreshFinancialAlerts } from "@/lib/financial-intel";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/finance/analysis?year_id=&class_id=&student_id=&format=csv
 *
 * Role-aware:
 * - admin/super (finance.reports): full financial intelligence: actuals, aging,
 *   monthly series, behavior, forecast (clearly labeled estimated) + alerts.
 * - parent: ONLY their own children's payment state (actuals, no forecast).
 * - teacher: forbidden (no finance permissions by design).
 *
 * Tenant: every branch aggregates ONLY the session school's rows
 * (SID = schoolIdOf(user); super_admin is an ordinary school member here).
 *
 * POST /api/finance/analysis { action: "remind" } — send payment reminders as
 * notifications to the parents of every student with an overdue/open balance.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;

  // ---------------- parent scope ----------------
  if (user.role === "parent") {
    const ids = parentStudentIds(user);
    if (!ids.length) return ok({ children: [] });
    const ph = ids.map(() => "?").join(",");
    const children = all<{
      student_id: number;
      first_name: string;
      last_name: string;
      class_name: string | null;
      invoiced: number;
      paid: number;
      outstanding: number;
      last_payment_date: string | null;
      next_due: string | null;
    }>(
      `WITH inv AS (
         SELECT i.student_id, i.id, i.due_date, i.status,
           (SELECT COALESCE(SUM(it.amount),0) FROM invoice_items it WHERE it.invoice_id = i.id) total,
           (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa WHERE pa.invoice_id = i.id) paid
         FROM invoices i
         WHERE i.student_id IN (${ph}) AND i.status IN ('unpaid','partial','paid') AND i.school_id = ?
       )
       SELECT s.id student_id, s.first_name, s.last_name, c.name class_name,
         ROUND(COALESCE((SELECT SUM(total) FROM inv WHERE inv.student_id = s.id), 0), 2) invoiced,
         ROUND(COALESCE((SELECT SUM(paid) FROM inv WHERE inv.student_id = s.id), 0), 2) paid,
         ROUND(COALESCE((SELECT SUM(max(total - paid, 0)) FROM inv WHERE inv.student_id = s.id), 0), 2) outstanding,
         (SELECT payment_date FROM payments p WHERE p.student_id = s.id AND p.school_id = ? ORDER BY p.payment_date DESC, p.id DESC LIMIT 1) last_payment_date,
         (SELECT MIN(due_date) FROM inv WHERE inv.student_id = s.id AND (SELECT SUM(max(total-paid,0)) FROM inv x WHERE x.id = inv.id AND x.student_id = inv.student_id) > 0) next_due
       FROM students s
       LEFT JOIN classes c ON c.id = s.class_id
       WHERE s.id IN (${ph}) AND s.status = 'active' AND s.school_id = ?
       ORDER BY s.first_name`,
      [...ids, SID, SID, ...ids, SID]
    );
    const history = all<{ receipt_no: string; amount: number; payment_date: string; method: string; student_id: number }>(
      `SELECT receipt_no, amount, payment_date, method, student_id FROM payments
       WHERE student_id IN (${ph}) AND school_id = ? ORDER BY payment_date DESC LIMIT 30`,
      [...ids, SID]
    );
    return ok({ children, history, scope: "parent" });
  }

  // ---------------- admin scope ----------------
  const denied = guard(user, "finance.reports");
  if (denied) return denied;

  const yearId = Number(p.get("year_id")) || currentAcademicYearId(SID) || -1;
  const classId = Number(p.get("class_id")) || null;
  const studentId = Number(p.get("student_id")) || null;

  const analysis = computeFinanceAnalysis({ yearId, classId, studentId, schoolId: SID });
  const alerts = refreshFinancialAlerts(yearId, SID);

  if (p.get("format") === "csv") {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines: string[] = [];
    lines.push(["section", "key", "value1", "value2", "value3"].map(esc).join(","));
    lines.push(["totals", "invoiced", analysis.totals.invoiced, analysis.totals.paid, analysis.totals.outstanding].map(esc).join(","));
    lines.push(["totals", "overdue", analysis.totals.overdue, analysis.totals.expenses, analysis.totals.netResult].map(esc).join(","));
    lines.push(["totals", "collection_rate", analysis.totals.collectionRate, "", ""].map(esc).join(","));
    for (const b of analysis.aging) lines.push(["aging", b.key, b.total, b.count, ""].map(esc).join(","));
    for (const m of analysis.monthly) lines.push(["monthly_actual", m.m, m.income, m.expenses, m.net].map(esc).join(","));
    for (const s of analysis.topOutstanding)
      lines.push(["student", `${s.first_name} ${s.last_name}`, s.invoiced, s.paid, s.outstanding].map(esc).join(","));
    for (const f of analysis.forecast)
      lines.push(["forecast_estimated", f.m, f.baseline, f.expectedCollection, f.total].map(esc).join(","));
    lines.push(["behavior", "on_time_rate", analysis.behavior.onTimeRate, analysis.behavior.avgDaysLate, analysis.behavior.paymentsAnalyzed].map(esc).join(","));
    return new Response("\ufeff" + lines.join("\r\n"), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="finance-analysis.csv"' },
    });
  }

  return ok({ analysis, alerts, scope: "admin" });
}

/** POST { action: "remind" | "dismiss" } — payment reminders for outstanding
 *  balances (notifications to linked parent users) / dismiss a financial alert. Perm: payments.manage. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "payments.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const body = (await req.json().catch(() => null)) as { action?: string; alert_id?: number; clientUuid?: string } | null;

  if (body?.action === "dismiss" && body.alert_id) {
    // tenant: alerts carry no school_id; they are scoped through their academic
    // year, so only alerts of the session school's years can be dismissed
    const res = run(
      `UPDATE financial_alerts SET status = 'dismissed', updated_at = datetime('now')
       WHERE id = ? AND status = 'active'
         AND academic_year_id IN (SELECT id FROM academic_years WHERE school_id = ?)`,
      [Number(body.alert_id), SID]
    );
    if (!res.changes) return fail("not_found", 404);
    return ok({ dismissed: true, id: Number(body.alert_id) });
  }

  if (body?.action !== "remind") return fail("bad_request", 400, "unknown_action");

  const yearId = currentAcademicYearId(SID) ?? -1;
  // tenant: outstanding balances of the session school only
  const rows = all<{ student_id: number; parent_id: number; bal: number }>(
    `SELECT s.id student_id, l.parent_id,
       ROUND(SUM(max(
         (SELECT COALESCE(SUM(it.amount),0) FROM invoice_items it WHERE it.invoice_id = i.id)
         - (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 0)), 2) bal
     FROM invoices i
     JOIN students s ON s.id = i.student_id
     JOIN student_parent_links l ON l.student_id = s.id
     WHERE i.academic_year_id = ? AND i.status IN ('unpaid','partial') AND i.school_id = ? AND s.school_id = ?
     GROUP BY s.id, l.parent_id HAVING bal > 0`,
    [yearId, SID, SID]
  );

  let sent = 0;
  for (const r of rows) {
    const pu = get<{ id: number }>("SELECT id FROM users WHERE parent_id = ? AND active = 1 AND school_id = ?", [r.parent_id, SID]);
    const s = get<{ student_no: string; first_name: string; last_name: string }>(
      "SELECT student_no, first_name, last_name FROM students WHERE id = ? AND school_id = ?",
      [r.student_id, SID]
    );
    if (!pu || !s) continue;
    // title is an i18n KEY (the client translates it); body is neutral facts.
    // tenant: the notification is stamped with the session school
    run(
      "INSERT INTO notifications (user_id, title, body, type, link, school_id) VALUES (?,?,?,?,?,?)",
      [pu.id, "ntf.paymentReminder", `${s.student_no} · ${r.bal}`, "payment", "/parent/finance", SID]
    );
    sent++;
  }
  return ok({ reminders: sent, yearId });
}
