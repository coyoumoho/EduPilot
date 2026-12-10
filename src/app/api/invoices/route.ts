import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Document numbers: the seeded demo rows (INV-202612-0228, RC-00157 …) were
 * written directly without the counters table, so a counter must initialize
 * itself from the highest existing number of the same shape before use —
 * otherwise nextNumber() would collide with existing numbers.
 */
function nextSeq(counter: string, prefix: string, table: string, column: string): string {
  return tx(() => {
    let next = get<{ next: number }>("SELECT next FROM counters WHERE name = ?", [counter])?.next;
    if (!next) {
      const glob = `${prefix}${"[0-9]".repeat(5)}`;
      const max =
        get<{ m: number }>(
          `SELECT COALESCE(MAX(CAST(SUBSTR(${column}, ${prefix.length + 1}) AS INTEGER)), 0) m
           FROM ${table} WHERE ${column} GLOB ?`,
          [glob]
        )?.m ?? 0;
      next = max + 1;
      run("INSERT INTO counters (name, next) VALUES (?, ?)", [counter, next]);
    }
    const no = `${prefix}${String(next).padStart(5, "0")}`;
    run("UPDATE counters SET next = next + 1 WHERE name = ?", [counter]);
    return no;
  });
}

const BASE_QUERY = `
  SELECT i.id, i.invoice_no, i.student_id, i.academic_year_id, i.period, i.issue_date, i.due_date, i.status, i.notes,
    s.first_name, s.last_name, s.name_ar, s.student_no, s.class_id, c.name class_name,
    ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
    ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
  FROM invoices i
  JOIN students s ON s.id = i.student_id
  LEFT JOIN classes c ON c.id = s.class_id`;

/** GET /api/invoices?q=&student_id=&status=&month=YYYY-MM&class_id=&page=&page_size= */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "invoices.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const studentId = Number(p.get("student_id")) || null;
  const status = p.get("status") ?? "";
  const month = p.get("month") ?? "";
  const classId = Number(p.get("class_id")) || null;

  // tenant: invoices of the session school only
  const where: string[] = ["i.school_id = ?"];
  const params: unknown[] = [SID];
  if (q) {
    where.push("(s.first_name LIKE ? OR s.last_name LIKE ? OR s.student_no LIKE ? OR s.name_ar LIKE ? OR i.invoice_no LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (studentId) {
    where.push("i.student_id = ?");
    params.push(studentId);
  }
  // status: unpaid|partial|paid|void, "open" = unpaid+partial (used by payment allocation)
  if (status === "open") where.push("i.status IN ('unpaid','partial')");
  else if (status && status !== "all") {
    where.push("i.status = ?");
    params.push(status);
  }
  if (month && MONTH_RE.test(month)) {
    where.push("i.period = ?");
    params.push(month);
  }
  if (classId) {
    where.push("s.class_id = ?");
    params.push(classId);
  }

  const sql = `${BASE_QUERY} WHERE ${where.join(" AND ")} ORDER BY i.period DESC, s.last_name, s.first_name`;
  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(200, parseIntDef(p.get("page_size"), 20));
  const total =
    (get<{ n: number }>(
      `SELECT COUNT(*) n FROM invoices i JOIN students s ON s.id = i.student_id LEFT JOIN classes c ON c.id = s.class_id
       WHERE ${where.join(" AND ")}`,
      params
    )?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return ok({ rows, total, page, pages: Math.ceil(total / pageSize) });
}

interface GenerateInput {
  action: "generate";
  month: string;
  clientUuid?: string;
  deviceId?: string;
}

/**
 * POST /api/invoices {action:"generate", month:"YYYY-MM"}
 * Creates one invoice per active student without one for that student+period;
 * line items = active recurring fee structures of the academic year matching
 * the student's grade level (NULL level = all levels).
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "invoices.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as GenerateInput;

  if (body.action !== "generate") return fail("bad_request", 400, "unknown_action");
  const month = String(body.month ?? "");
  if (!MONTH_RE.test(month)) return fail("bad_request", 400, "invalid_month");
  const yearId = currentAcademicYearId(SID);
  if (!yearId) return fail("bad_request", 400, "missing_year");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true, n: 0, m: 0 });
  }

  // tenant: only the session school's active students / fees / existing invoices
  const students = all<{ id: number; grade_level_id: number | null; is_demo: number }>(
    "SELECT id, grade_level_id, is_demo FROM students WHERE status = 'active' AND school_id = ? ORDER BY last_name, first_name",
    [SID]
  );
  const existing = new Set(
    all<{ student_id: number }>(
      "SELECT student_id FROM invoices WHERE academic_year_id = ? AND period = ? AND school_id = ?",
      [yearId, month, SID]
    ).map((r) => r.student_id)
  );
  const fees = all<{
    id: number;
    name: string;
    amount: number;
    grade_level_id: number | null;
    is_demo: number;
  }>(
    "SELECT id, name, amount, grade_level_id, is_demo FROM fee_structures WHERE academic_year_id = ? AND active = 1 AND recurring = 1 AND school_id = ? ORDER BY id",
    [yearId, SID]
  );

  const today = schoolToday(SID);
  let generated = 0;
  let skipped = 0;
  tx(() => {
    for (const s of students) {
      if (existing.has(s.id)) {
        skipped++;
        continue;
      }
      const items = fees.filter((f) => f.grade_level_id === null || f.grade_level_id === s.grade_level_id);
      if (!items.length) {
        skipped++; // no recurring fees apply — nothing to invoice
        continue;
      }
      const invoiceNo = nextSeq("invoice", "INV-", "invoices", "invoice_no");
      run(
        `INSERT INTO invoices (invoice_no, student_id, academic_year_id, period, issue_date, due_date, status, school_id, created_by, is_demo)
         VALUES (?,?,?,?,?,?,'unpaid',?,?,?)`,
        [invoiceNo, s.id, yearId, month, today, `${month}-10`, SID, user.id, user.is_demo || s.is_demo ? 1 : 0]
      );
      const invId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
      for (const f of items) {
        run("INSERT INTO invoice_items (invoice_id, label, amount, fee_structure_id) VALUES (?,?,?,?)", [
          invId,
          f.name,
          f.amount,
          f.id,
        ]);
      }
      generated++;
    }
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status) VALUES (?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "invoices", "create", "applied"]);
  }
  auditLog(user.id, "create", "invoice", undefined, { action: "generate", month, generated, skipped });
  return ok({ n: generated, m: skipped }, 201);
}
