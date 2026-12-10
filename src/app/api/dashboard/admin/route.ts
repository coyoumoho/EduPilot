import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { all, get } from "@/lib/db";
import { getSettings, currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * Administration dashboard aggregates — computed from real records only,
 * restricted to the administrator's own school (SID).
 * Optional filters: ?year=<academic_year_id>&month=YYYY-MM&class_id=&term_id=
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user || (user.role !== "admin" && user.role !== "super_admin")) {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }

  const SID = schoolIdOf(user);
  const params = req.nextUrl.searchParams;
  const yearId = Number(params.get("year")) || currentAcademicYearId(SID) || null;
  const month = params.get("month") || schoolToday(SID).slice(0, 7);
  const classId = Number(params.get("class_id")) || null;

  const clsFilter = classId ? "AND s.class_id = " + classId : "";

  // ---- KPIs ----
  const totalStudents = (get(`SELECT COUNT(*) n FROM students s WHERE s.status='active' AND s.school_id = ? ${clsFilter}`, [SID])?.n ?? 0) as number;
  const totalTeachers = (get("SELECT COUNT(*) n FROM teachers WHERE archived=0 AND school_id = ?", [SID])?.n ?? 0) as number;
  const totalClasses = (get("SELECT COUNT(*) n FROM classes WHERE archived=0 AND academic_year_id=? AND school_id = ?", [yearId, SID])?.n ?? 0) as number;

  const today = schoolToday(SID);
  const attToday = get<{ present: number; absent: number; late: number; excused: number }>(
    `SELECT
       SUM(CASE WHEN ar.status='present' THEN 1 ELSE 0 END) present,
       SUM(CASE WHEN ar.status='absent' THEN 1 ELSE 0 END) absent,
       SUM(CASE WHEN ar.status='late' THEN 1 ELSE 0 END) late,
       SUM(CASE WHEN ar.status='excused' THEN 1 ELSE 0 END) excused
     FROM attendance_records ar
     JOIN students s ON s.id = ar.student_id
     WHERE ar.date = ? AND s.school_id = ? ${clsFilter ? "AND s.class_id = " + (classId as number) : ""}`,
    [today, SID]
  ) ?? { present: 0, absent: 0, late: 0, excused: 0 };

  const monthlyRevenue = (get(
    "SELECT COALESCE(SUM(p.amount),0) v FROM payments p JOIN students s ON s.id=p.student_id WHERE strftime('%Y-%m', p.payment_date)=? AND s.school_id = ? " + clsFilter,
    [month, SID]
  )?.v ?? 0) as number;
  const monthlyExpenses = (get(
    "SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE strftime('%Y-%m', expense_date)=? AND school_id = ?",
    [month, SID]
  )?.v ?? 0) as number;
  const outstanding = (get(
    `SELECT COALESCE(SUM(inv_total - COALESCE(paid,0)),0) v
     FROM (
       SELECT i.id,
         (SELECT COALESCE(SUM(amount),0) FROM invoice_items WHERE invoice_id = i.id) inv_total,
         (SELECT COALESCE(SUM(amount),0) FROM payment_allocations WHERE invoice_id = i.id) paid
       FROM invoices i
       WHERE i.status IN ('unpaid','partial') AND i.academic_year_id = ? AND i.school_id = ?
     )`,
    [yearId, SID]
  )?.v ?? 0) as number;

  // ---- charts ----
  const enrollment = all<{ m: string; n: number }>(
    `SELECT strftime('%Y-%m', enrollment_date) m, COUNT(*) n FROM students WHERE status='active' AND school_id = ? GROUP BY m ORDER BY m DESC LIMIT 9`,
    [SID]
  ).reverse();

  const attendanceWeekly = all<{ w: string; rate: number; absent: number }>(
    `SELECT strftime('%Y-%W', date) w,
       ROUND(100.0 * SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) / COUNT(*), 1) rate,
       SUM(CASE WHEN status='absent' THEN 1 ELSE 0 END) absent
     FROM attendance_records WHERE school_id = ? GROUP BY w ORDER BY w DESC LIMIT 8`,
    [SID]
  ).reverse();

  const monthsSeries = all<{ m: string }>(
    "SELECT DISTINCT strftime('%Y-%m', payment_date) m FROM payments WHERE school_id = ? UNION SELECT DISTINCT strftime('%Y-%m', expense_date) m FROM expenses WHERE school_id = ? ORDER BY m DESC LIMIT 6",
    [SID, SID]
  ).map((r) => r.m);

  const revenueByMonth = monthsSeries.map((m) => ({
    m,
    revenue: (get("SELECT COALESCE(SUM(amount),0) v FROM payments WHERE strftime('%Y-%m', payment_date)=? AND school_id = ?", [m, SID])?.v ?? 0) as number,
    expenses: (get("SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE strftime('%Y-%m', expense_date)=? AND school_id = ?", [m, SID])?.v ?? 0) as number,
  }));

  const collectionByMonth = monthsSeries.map((m) => {
    const invoiced = (get(
      `SELECT COALESCE(SUM(x.t),0) v FROM (SELECT i.id, SUM(inv.amount) t FROM invoices i JOIN invoice_items inv ON inv.invoice_id=i.id WHERE i.period=? AND i.status!='void' AND i.school_id = ? GROUP BY i.id) x`,
      [m, SID]
    )?.v ?? 0) as number;
    const collected = (get(
      `SELECT COALESCE(SUM(pa.amount),0) v FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE strftime('%Y-%m', p.payment_date)=? AND p.school_id = ?`,
      [m, SID]
    )?.v ?? 0) as number;
    return { m, invoiced, collected, rate: invoiced > 0 ? Math.round((collected / invoiced) * 1000) / 10 : 0 };
  });

  const expensesByCategory = all<{ category: string; total: number }>(
    "SELECT category, SUM(amount) total FROM expenses WHERE school_id = ? GROUP BY category ORDER BY total DESC",
    [SID]
  );

  const performanceByClass = all<{ class_name: string; avg: number }>(
    `SELECT c.name class_name, ROUND(AVG(g.score / g.max_score * 20), 2) avg
     FROM grades g JOIN classes c ON c.id = g.class_id
     WHERE c.academic_year_id = ? AND c.school_id = ?
     GROUP BY c.id ORDER BY c.name`,
    [yearId, SID]
  );

  const classDistribution = all<{ name: string; students: number }>(
    `SELECT c.name, COUNT(s.id) students FROM classes c
     LEFT JOIN students s ON s.class_id = c.id AND s.status='active'
     WHERE c.academic_year_id=? AND c.archived=0 AND c.school_id = ? GROUP BY c.id ORDER BY c.name`,
    [yearId, SID]
  );

  // ---- lists ----
  const recentActivities = all(
    `SELECT al.action, al.entity, al.entity_id, al.created_at, u.full_name
     FROM audit_logs al LEFT JOIN users u ON u.id=al.user_id
     WHERE al.school_id = ?
     ORDER BY al.id DESC LIMIT 8`,
    [SID]
  );
  const upcoming = all(
    `SELECT title, publish_date, priority FROM announcements
     WHERE publish_date >= date('now','localtime') AND (expiry_date IS NULL OR expiry_date >= date('now','localtime')) AND school_id = ?
     ORDER BY publish_date LIMIT 5`,
    [SID]
  );
  const classesWithoutAttendance = (get(
    `SELECT COUNT(DISTINCT c.id) n FROM classes c
     WHERE c.academic_year_id=? AND c.archived=0 AND c.school_id = ?
       AND NOT EXISTS (SELECT 1 FROM attendance_records ar WHERE ar.class_id=c.id AND ar.date=?)`,
    [yearId, SID, today]
  )?.n ?? 0) as number;
  const overdueInvoices = (get(
    `SELECT COUNT(*) n FROM invoices WHERE status IN ('unpaid','partial') AND due_date IS NOT NULL AND due_date < ? AND school_id = ?`,
    [today, SID]
  )?.n ?? 0) as number;

  return NextResponse.json({
    ok: true,
    data: {
      kpis: {
        totalStudents, totalTeachers, totalClasses,
        presentToday: attToday.present ?? 0,
        absentToday: attToday.absent ?? 0,
        lateToday: attToday.late ?? 0,
        monthlyRevenue, monthlyExpenses, outstanding,
        netResult: monthlyRevenue - monthlyExpenses,
        month, yearId,
      },
      charts: { enrollment, attendanceWeekly, revenueByMonth, collectionByMonth, expensesByCategory, performanceByClass, classDistribution },
      recentActivities,
      upcoming,
      pendingTasks: { classesWithoutAttendance, overdueInvoices },
    },
  });
}
