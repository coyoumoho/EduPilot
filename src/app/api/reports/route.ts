import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { classGradeAggs, generalAverages, subjectCoefficients, round2 } from "@/lib/averages";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/reports?type=...&format=json|csv
 * Types: students | class-list | attendance | performance | workload | collection |
 *        outstanding | expenses | income | academic
 * Type-specific params: class_id, term_id, academic_year_id, from/to (YYYY-MM).
 */

const MONTH_RE = /^\d{4}-\d{2}$/;

/** (first day, last day) of a YYYY-MM month, as YYYY-MM-DD strings. */
function monthBounds(m: string): [string, string] {
  const [y, mo] = m.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return [`${m}-01`, `${m}-${String(last).padStart(2, "0")}`];
}

/** Every month between two YYYY-MM values (inclusive). */
function monthRange(from: string, to: string): string[] {
  const list: string[] = [];
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  let y = fy;
  let m = fm;
  while ((y < ty || (y === ty && m <= tm)) && list.length < 120) {
    list.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return list.length ? list : [from];
}

function csvBlock(header: string[], rows: Record<string, unknown>[]): string {
  return [header.join(","), ...rows.map((r) => header.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
}

function csvResponse(blocks: string[], filename: string): NextResponse {
  return new NextResponse("\uFEFF" + blocks.join("\n\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

/** Minutes since midnight for an HH:MM string. */
function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "reports.view");
  if (denied) return denied;

  const p = req.nextUrl.searchParams;
  const SID = schoolIdOf(user);
  const type = (p.get("type") ?? "").trim();
  const format = p.get("format");
  const classId = Number(p.get("class_id")) || 0;
  const termId = Number(p.get("term_id")) || 0;
  const yearId = Number(p.get("academic_year_id")) || currentAcademicYearId(SID) || -1;
  const monthNow = schoolToday(SID).slice(0, 7);
  const from = MONTH_RE.test(p.get("from") ?? "") ? (p.get("from") as string) : monthNow;
  const to = MONTH_RE.test(p.get("to") ?? "") ? (p.get("to") as string) : monthNow;
  const dateFrom = monthBounds(from)[0];
  const dateTo = monthBounds(to)[1];

  // ------------------------------------------------------------------ students
  if (type === "students") {
    const where: string[] = ["s.status = 'active'", "s.school_id = ?"];
    const params: unknown[] = [SID];
    if (classId) {
      where.push("s.class_id = ?");
      params.push(classId);
    }
    const rows = all<Record<string, unknown>>(
      `SELECT s.student_no, s.first_name, s.last_name, s.name_ar, s.gender, s.birth_date,
         s.enrollment_date, s.status, c.name class_name, gl.name level_name
       FROM students s
       LEFT JOIN classes c ON c.id = s.class_id
       LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id
       WHERE ${where.join(" AND ")}
       ORDER BY s.last_name, s.first_name`,
      params
    );
    const header = ["student_no", "first_name", "last_name", "name_ar", "gender", "birth_date", "class_name", "level_name", "status", "enrollment_date"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "students.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ class-list
  if (type === "class-list") {
    if (!classId) return fail("bad_request", 400, "class_id_required");
    const cls = get<{ name: string; level_name: string; room: string | null; year_name: string }>(
      `SELECT c.name, gl.name level_name, c.room, ay.name year_name
       FROM classes c JOIN grade_levels gl ON gl.id=c.grade_level_id JOIN academic_years ay ON ay.id=c.academic_year_id
       WHERE c.id = ? AND c.school_id = ?`,
      [classId, SID]
    );
    if (!cls) return fail("not_found", 404);
    const rows = all<Record<string, unknown>>(
      `SELECT s.student_no, s.first_name, s.last_name, s.name_ar, s.gender, s.birth_date
       FROM students s WHERE s.class_id = ? AND s.status = 'active' AND s.school_id = ?
       ORDER BY s.last_name, s.first_name`,
      [classId, SID]
    );
    const header = ["student_no", "first_name", "last_name", "name_ar", "gender", "birth_date"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "class-list.csv");
    return ok({ type, header, rows, class: cls });
  }

  // ------------------------------------------------------------------ attendance
  if (type === "attendance") {
    const params: unknown[] = [dateFrom, dateTo, SID];
    let clsFilter = "";
    if (classId) {
      clsFilter = "AND ar.class_id = ?";
      params.push(classId);
    }
    const daily = all<Record<string, unknown>>(
      `SELECT c.name class_name, ar.date,
         SUM(CASE WHEN ar.status='present' THEN 1 ELSE 0 END) present,
         SUM(CASE WHEN ar.status='absent' THEN 1 ELSE 0 END) absent,
         SUM(CASE WHEN ar.status='late' THEN 1 ELSE 0 END) late,
         SUM(CASE WHEN ar.status='excused' THEN 1 ELSE 0 END) excused,
         COUNT(*) total
       FROM attendance_records ar JOIN classes c ON c.id = ar.class_id
       WHERE ar.date BETWEEN ? AND ? AND c.school_id = ? ${clsFilter}
       GROUP BY c.id, ar.date ORDER BY ar.date, c.name`,
      params
    );
    for (const r of daily) {
      const total = Number(r.total) || 0;
      r.rate = total ? round2((Number(r.present) / total) * 100) : 0;
    }
    const repParams: unknown[] = [dateFrom, dateTo, SID];
    if (classId) repParams.push(classId);
    const repeated = all<Record<string, unknown>>(
      `SELECT s.student_no, s.first_name, s.last_name, c.name class_name, COUNT(*) absences
       FROM attendance_records ar
       JOIN students s ON s.id = ar.student_id
       JOIN classes c ON c.id = ar.class_id
       WHERE ar.status = 'absent' AND ar.date BETWEEN ? AND ? AND s.school_id = ? ${classId ? "AND ar.class_id = ?" : ""}
       GROUP BY s.id HAVING COUNT(*) >= 3
       ORDER BY absences DESC, s.last_name`,
      repParams
    );
    const dailyHeader = ["class_name", "date", "present", "absent", "late", "excused", "total", "rate_percent"];
    const repeatedHeader = ["student_no", "first_name", "last_name", "class_name", "absences"];
    if (format === "csv") {
      return csvResponse([csvBlock(dailyHeader, daily), csvBlock(repeatedHeader, repeated)], "attendance.csv");
    }
    return ok({ type, header: dailyHeader, rows: daily, repeated });
  }

  // ------------------------------------------------------------------ performance
  if (type === "performance") {
    const clsParams: unknown[] = [yearId, SID];
    const clsWhere = classId ? "AND c.id = ?" : "";
    if (classId) clsParams.push(classId);
    const classes = all<{ id: number; name: string }>(
      `SELECT c.id, c.name FROM classes c WHERE c.academic_year_id = ? AND c.archived = 0 AND c.school_id = ? ${clsWhere} ORDER BY c.name`,
      clsParams
    );
    const coefs = subjectCoefficients();
    const rows: Record<string, unknown>[] = [];
    for (const cls of classes) {
      const avgs = generalAverages(classGradeAggs(cls.id, termId || null), coefs);
      const students = all<{ id: number; student_no: string; first_name: string; last_name: string }>(
        `SELECT s.id, s.student_no, s.first_name, s.last_name FROM students s
         WHERE s.class_id = ? AND s.status = 'active' ORDER BY s.last_name, s.first_name`,
        [cls.id]
      );
      let sum = 0;
      let n = 0;
      const studentRows: Record<string, unknown>[] = [];
      for (const st of students) {
        const avg = avgs.get(st.id);
        if (avg === undefined) continue;
        const v = round2(avg);
        sum += v;
        n++;
        studentRows.push({
          class_name: cls.name,
          student_no: st.student_no,
          name: `${st.last_name} ${st.first_name}`,
          general_average: v,
          class_average: 0,
        });
      }
      const classAverage = n ? round2(sum / n) : null;
      for (const r of studentRows) r.class_average = classAverage;
      rows.push(...studentRows);
    }
    const header = ["class_name", "student_no", "name", "general_average", "class_average"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "performance.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ workload
  if (type === "workload") {
    const teachers = all<{ id: number; first_name: string; last_name: string }>(
      "SELECT t.id, t.first_name, t.last_name FROM teachers t WHERE t.archived = 0 AND t.school_id = ? ORDER BY t.last_name, t.first_name",
      [SID]
    );
    const sessions = all<{ teacher_id: number; start_time: string; end_time: string }>(
      "SELECT teacher_id, start_time, end_time FROM timetable_sessions WHERE academic_year_id = ? AND school_id = ?",
      [yearId, SID]
    );
    const hours = new Map<number, number>();
    for (const s of sessions) {
      const dur = (minutes(s.end_time) - minutes(s.start_time)) / 60;
      hours.set(s.teacher_id, (hours.get(s.teacher_id) ?? 0) + dur);
    }
    const rows = teachers.map((t) => {
      const classes =
        (get<{ n: number }>(
          "SELECT COUNT(DISTINCT class_id) n FROM teacher_assignments WHERE teacher_id = ? AND academic_year_id = ? AND school_id = ?",
          [t.id, yearId, SID]
        )?.n ?? 0) as number;
      const subjects =
        (get<{ n: number }>(
          "SELECT COUNT(DISTINCT subject_id) n FROM teacher_assignments WHERE teacher_id = ? AND academic_year_id = ? AND school_id = ?",
          [t.id, yearId, SID]
        )?.n ?? 0) as number;
      return {
        teacher: `${t.first_name} ${t.last_name}`,
        classes,
        subjects,
        weekly_hours: round2(hours.get(t.id) ?? 0),
      };
    });
    const header = ["teacher", "classes", "subjects", "weekly_hours"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "workload.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ collection
  if (type === "collection") {
    const rows = monthRange(from, to).map((m) => {
      const invoiced =
        (get<{ v: number }>(
          `SELECT COALESCE(SUM(x.t),0) v FROM (
             SELECT i.id, SUM(inv.amount) t FROM invoices i JOIN invoice_items inv ON inv.invoice_id = i.id
             WHERE i.period = ? AND i.status != 'void' AND i.school_id = ? GROUP BY i.id) x`,
          [m, SID]
        )?.v ?? 0) as number;
      const collected =
        (get<{ v: number }>(
          `SELECT COALESCE(SUM(pa.amount),0) v FROM payment_allocations pa
           JOIN payments p ON p.id = pa.payment_id WHERE strftime('%Y-%m', p.payment_date) = ? AND p.school_id = ?`,
          [m, SID]
        )?.v ?? 0) as number;
      return {
        month: m,
        invoiced: round2(invoiced),
        collected: round2(collected),
        rate_percent: invoiced > 0 ? round2((collected / invoiced) * 100) : 0,
      };
    });
    const header = ["month", "invoiced", "collected", "rate_percent"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "collection.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ outstanding
  if (type === "outstanding") {
    const params: unknown[] = [SID];
    let clsFilter = "";
    if (classId) {
      clsFilter = "AND s.class_id = ?";
      params.push(classId);
    }
    const base = all<{
      student_no: string;
      first_name: string;
      last_name: string;
      class_name: string | null;
      invoiced: number;
      paid: number;
    }>(
      `SELECT s.student_no, s.first_name, s.last_name, c.name class_name,
         (SELECT COALESCE(SUM(ii.amount),0) FROM invoice_items ii JOIN invoices i2 ON i2.id = ii.invoice_id
           WHERE i2.student_id = s.id AND i2.status IN ('unpaid','partial')) invoiced,
         (SELECT COALESCE(SUM(pa.amount),0) FROM payment_allocations pa JOIN invoices i3 ON i3.id = pa.invoice_id
           WHERE i3.student_id = s.id AND i3.status IN ('unpaid','partial')) paid
       FROM students s LEFT JOIN classes c ON c.id = s.class_id
       WHERE s.status = 'active' AND s.school_id = ? ${clsFilter}
       ORDER BY s.last_name, s.first_name`,
      params
    );
    const rows = base
      .map((r) => ({
        student_no: r.student_no,
        name: `${r.last_name} ${r.first_name}`,
        class_name: r.class_name,
        invoiced: round2(r.invoiced),
        paid: round2(r.paid),
        remaining: round2(r.invoiced - r.paid),
      }))
      .filter((r) => r.remaining > 0.004);
    const header = ["student_no", "name", "class_name", "invoiced", "paid", "remaining"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "outstanding.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ expenses
  if (type === "expenses") {
    const rows = all<{ category: string; n: number; total: number }>(
      `SELECT category, COUNT(*) n, ROUND(SUM(amount), 2) total
       FROM expenses WHERE expense_date BETWEEN ? AND ? AND school_id = ?
       GROUP BY category ORDER BY total DESC`,
      [dateFrom, dateTo, SID]
    );
    const header = ["category", "count", "total"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "expenses.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ income
  if (type === "income") {
    const byMonth = all<{ m: string; method: string; total: number }>(
      `SELECT strftime('%Y-%m', payment_date) m, method, ROUND(SUM(amount), 2) total
       FROM payments WHERE payment_date BETWEEN ? AND ? AND school_id = ?
       GROUP BY m, method ORDER BY m`,
      [dateFrom, dateTo, SID]
    );
    const rows = monthRange(from, to).map((m) => {
      const row: Record<string, unknown> = { month: m };
      let total = 0;
      for (const method of ["cash", "cheque", "transfer", "card", "other"]) {
        const v = byMonth.find((r) => r.m === m && r.method === method)?.total ?? 0;
        row[method] = v;
        total += v;
      }
      row.total = round2(total);
      return row;
    });
    const header = ["month", "cash", "cheque", "transfer", "card", "other", "total"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "income.csv");
    return ok({ type, header, rows });
  }

  // ------------------------------------------------------------------ academic
  if (type === "academic") {
    const classes = all<{ id: number; name: string }>(
      "SELECT c.id, c.name FROM classes c WHERE c.academic_year_id = ? AND c.archived = 0 AND c.school_id = ? ORDER BY c.name",
      [yearId, SID]
    );
    const coefs = subjectCoefficients();
    const att = all<{ class_id: number; present: number; total: number }>(
      `SELECT class_id,
         SUM(CASE WHEN status='present' THEN 1 ELSE 0 END) present,
         COUNT(*) total
       FROM attendance_records WHERE school_id = ? GROUP BY class_id`,
      [SID]
    );
    const attMap = new Map(att.map((r) => [r.class_id, r]));
    const rows = classes.map((cls) => {
      const avgs = generalAverages(classGradeAggs(cls.id, termId || null), coefs);
      const values = [...avgs.values()];
      const avg = values.length ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null;
      const min = values.length ? round2(Math.min(...values)) : null;
      const max = values.length ? round2(Math.max(...values)) : null;
      const students = all<{ id: number; first_name: string; last_name: string }>(
        "SELECT s.id, s.first_name, s.last_name FROM students s WHERE s.class_id = ? AND s.status = 'active'",
        [cls.id]
      );
      const top3 = students
        .filter((s) => avgs.has(s.id))
        .map((s) => ({ name: `${s.first_name} ${s.last_name}`, avg: round2(avgs.get(s.id) as number) }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 3);
      const a = attMap.get(cls.id);
      const rate = a && a.total ? round2((a.present / a.total) * 100) : null;
      return {
        class_name: cls.name,
        average: avg,
        min,
        max,
        top3_students: top3.map((x) => `${x.name} (${x.avg})`).join("; "),
        attendance_rate_percent: rate,
      };
    });
    const header = ["class_name", "average", "min", "max", "top3_students", "attendance_rate_percent"];
    if (format === "csv") return csvResponse([csvBlock(header, rows)], "academic.csv");
    return ok({ type, header, rows });
  }

  return fail("bad_request", 400, "unknown_report_type");
}
