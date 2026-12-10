import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const METHODS = ["cash", "cheque", "transfer", "card", "other"] as const;
type PayMethod = (typeof METHODS)[number];

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Receipt numbers: the seeded demo rows (RC-00001 … RC-00157) were written
 * directly without the counters table, so the counter initializes itself from
 * the highest existing number before use.
 */
function nextReceipt(): string {
  return tx(() => {
    let next = get<{ next: number }>("SELECT next FROM counters WHERE name = 'receipt'")?.next;
    if (!next) {
      const max =
        get<{ m: number }>(
          `SELECT COALESCE(MAX(CAST(SUBSTR(receipt_no, 4) AS INTEGER)), 0) m
           FROM payments WHERE receipt_no GLOB 'RC-[0-9][0-9][0-9][0-9][0-9]'`
        )?.m ?? 0;
      next = max + 1;
      run("INSERT INTO counters (name, next) VALUES ('receipt', ?)", [next]);
    }
    const no = `RC-${String(next).padStart(5, "0")}`;
    run("UPDATE counters SET next = next + 1 WHERE name = 'receipt'", []);
    return no;
  });
}

const BASE_QUERY = `
  SELECT p.id, p.receipt_no, p.student_id, p.amount, p.method, p.payment_date, p.reference, p.notes,
    s.first_name, s.last_name, s.name_ar, s.student_no,
    (SELECT COUNT(*) FROM payment_allocations pa WHERE pa.payment_id = p.id) alloc_count,
    ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.payment_id = p.id), 2) alloc_total
  FROM payments p
  JOIN students s ON s.id = p.student_id`;

/** GET /api/payments?q=&student_id=&method=&month=YYYY-MM&page=&page_size=&format=csv */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "payments.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const studentId = Number(p.get("student_id")) || null;
  const method = p.get("method") ?? "";
  const month = p.get("month") ?? "";
  const format = p.get("format");

  // tenant: payments of the session school only (list, CSV export, count)
  const where: string[] = ["p.school_id = ?"];
  const params: unknown[] = [SID];
  if (q) {
    where.push("(p.receipt_no LIKE ? OR p.reference LIKE ? OR s.first_name LIKE ? OR s.last_name LIKE ? OR s.student_no LIKE ? OR s.name_ar LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (studentId) {
    where.push("p.student_id = ?");
    params.push(studentId);
  }
  if (method && METHODS.includes(method as PayMethod)) {
    where.push("p.method = ?");
    params.push(method);
  }
  if (month && MONTH_RE.test(month)) {
    where.push("strftime('%Y-%m', p.payment_date) = ?");
    params.push(month);
  }

  const sql = `${BASE_QUERY} WHERE ${where.join(" AND ")} ORDER BY p.payment_date DESC, p.id DESC`;

  if (format === "csv") {
    const rows = all<Record<string, unknown>>(sql, params);
    const header = ["receipt_no", "student", "amount", "method", "payment_date", "reference", "allocations", "allocated_total"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((rw) =>
        [
          rw.receipt_no,
          `${rw.last_name}, ${rw.first_name}`,
          r2(Number(rw.amount)),
          rw.method,
          rw.payment_date,
          rw.reference ?? "",
          rw.alloc_count,
          r2(Number(rw.alloc_total)),
        ]
          .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
          .join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="payments.csv"` },
    });
  }

  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(200, parseIntDef(p.get("page_size"), 20));
  const total =
    (get<{ n: number }>(
      `SELECT COUNT(*) n FROM payments p JOIN students s ON s.id = p.student_id WHERE ${where.join(" AND ")}`,
      params
    )?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return ok({ rows, total, page, pages: Math.ceil(total / pageSize) });
}

interface AllocationInput {
  invoice_id: number;
  amount: number;
}

interface PaymentInput {
  student_id: number;
  amount: number;
  method: PayMethod;
  payment_date: string;
  reference?: string;
  notes?: string;
  allocations?: AllocationInput[];
  clientUuid?: string;
  deviceId?: string;
}

/** Open (unpaid/partial) invoices of a student, oldest first, with totals. */
function openInvoicesOf(studentId: number, schoolId: number) {
  return all<{ id: number; total: number; paid: number }>(
    `SELECT i.id,
       ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
       ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
     FROM invoices i
     WHERE i.student_id = ? AND i.status IN ('unpaid','partial') AND i.school_id = ?
     ORDER BY i.period ASC, i.issue_date ASC, i.id ASC`,
    [studentId, schoolId]
  );
}

/**
 * POST /api/payments — record a payment and allocate it to invoices.
 * Without explicit allocations the amount is applied oldest-first across the
 * student's open invoices; invoice statuses become paid/partial accordingly.
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "payments.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as PaymentInput;

  const studentId = Number(body.student_id);
  const amount = r2(Number(body.amount));
  const method = String(body.method ?? "");
  const paymentDate = String(body.payment_date ?? "");
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;

  if (!studentId || !Number.isFinite(Number(body.amount)) || amount <= 0) return fail("bad_request", 400, "missing_fields");
  if (!METHODS.includes(method as PayMethod)) return fail("bad_request", 400, "invalid_method");
  if (!dateRe.test(paymentDate)) return fail("bad_request", 400, "invalid_date");

  // tenant: the student must belong to the session school (404 otherwise —
  // paying another school's student is rejected)
  const student = get<{ id: number; is_demo: number }>(
    "SELECT id, is_demo FROM students WHERE id = ? AND school_id = ?",
    [studentId, SID]
  );
  if (!student) return fail("not_found", 404, "student_not_found");

  // idempotency (offline replay) — unique column + sync_log like the students exemplar
  if (body.clientUuid) {
    const dupRow = get<{ id: number }>("SELECT id FROM payments WHERE client_uuid = ?", [body.clientUuid]);
    if (dupRow) return ok({ duplicate: true, id: dupRow.id });
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // ---- allocation plan ----
  const open = openInvoicesOf(studentId, SID);
  const outstanding = r2(open.reduce((acc, i) => acc + r2(i.total - i.paid), 0));
  if (amount > outstanding + 0.01) return fail("pay.exceedsOutstanding", 409);

  let plan: { invoice_id: number; amount: number }[];
  if (Array.isArray(body.allocations) && body.allocations.length) {
    const map = new Map(open.map((i) => [i.id, i]));
    let sum = 0;
    plan = [];
    for (const a of body.allocations) {
      const inv = map.get(Number(a.invoice_id));
      const amt = r2(Number(a.amount));
      if (!inv || !Number.isFinite(Number(a.amount)) || amt <= 0) return fail("bad_request", 400, "invalid_allocation");
      const remaining = r2(inv.total - inv.paid);
      if (amt > remaining + 0.01) return fail("pay.exceedsOutstanding", 409);
      sum += amt;
      if (sum > amount + 0.01) return fail("bad_request", 400, "invalid_allocation");
      plan.push({ invoice_id: inv.id, amount: amt });
    }
  } else {
    // automatic oldest-first allocation up to the paid amount
    plan = [];
    let left = amount;
    for (const inv of open) {
      if (left < 0.01) break;
      const remaining = r2(inv.total - inv.paid);
      const a = r2(Math.min(remaining, left));
      if (a >= 0.01) {
        plan.push({ invoice_id: inv.id, amount: a });
        left = r2(left - a);
      }
    }
  }

  // ---- apply (transactional) ----
  let receiptNoOut = "";
  const paymentId = tx(() => {
    const receiptNo = nextReceipt();
    receiptNoOut = receiptNo;
    run(
      `INSERT INTO payments (receipt_no, student_id, amount, method, payment_date, reference, notes, received_by, client_uuid, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        receiptNo,
        studentId,
        amount,
        method,
        paymentDate,
        body.reference ? String(body.reference) : null,
        body.notes ? String(body.notes) : null,
        user.id,
        body.clientUuid ?? null,
        user.is_demo || student.is_demo ? 1 : 0,
        SID,
      ]
    );
    const id = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    for (const a of plan) {
      run("INSERT INTO payment_allocations (payment_id, invoice_id, amount) VALUES (?,?,?)", [id, a.invoice_id, a.amount]);
    }
    // refresh the status of every touched invoice (school-scoped defense in depth)
    for (const a of plan) {
      const t = get<{ total: number; paid: number }>(
        `SELECT
           ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = inv.id), 2) total,
           ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = inv.id), 2) paid
         FROM invoices inv WHERE inv.id = ? AND inv.school_id = ?`,
        [a.invoice_id, SID]
      );
      if (t) {
        const status = t.paid >= t.total - 0.005 ? "paid" : "partial";
        run("UPDATE invoices SET status = ? WHERE id = ? AND school_id = ?", [status, a.invoice_id, SID]);
      }
    }
    return id;
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "payments", "create", "applied", paymentId]);
  }
  auditLog(user.id, "create", "payment", paymentId, { receipt_no: receiptNoOut, amount, method, allocations: plan.length });
  return ok({ id: paymentId, receipt_no: receiptNoOut }, 201);
}
