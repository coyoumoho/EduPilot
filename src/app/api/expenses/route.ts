import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const CATEGORIES = ["salary", "rent", "electricity", "water", "supplies", "maintenance", "transport", "other"] as const;
type ExpenseCategory = (typeof CATEGORIES)[number];

const BASE_QUERY = `
  SELECT e.id, e.category, e.description, e.amount, e.expense_date, e.paid_to, e.reference, e.recorded_by, e.created_at, e.updated_at
  FROM expenses e`;

/** GET /api/expenses?category=&month=YYYY-MM&from=YYYY-MM&to=YYYY-MM&q=&page=&page_size=&format=csv */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "expenses.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;
  const category = p.get("category") ?? "";
  const month = p.get("month") ?? "";
  const from = p.get("from") ?? "";
  const to = p.get("to") ?? "";
  const q = (p.get("q") ?? "").trim();
  const format = p.get("format");

  // tenant: expenses of the session school only (list, CSV export, count)
  const where: string[] = ["e.school_id = ?"];
  const params: unknown[] = [SID];
  if (category && CATEGORIES.includes(category as ExpenseCategory)) {
    where.push("e.category = ?");
    params.push(category);
  }
  if (month && MONTH_RE.test(month)) {
    where.push("strftime('%Y-%m', e.expense_date) = ?");
    params.push(month);
  }
  if (from && MONTH_RE.test(from)) {
    where.push("strftime('%Y-%m', e.expense_date) >= ?");
    params.push(from);
  }
  if (to && MONTH_RE.test(to)) {
    where.push("strftime('%Y-%m', e.expense_date) <= ?");
    params.push(to);
  }
  if (q) {
    where.push("(e.description LIKE ? OR e.paid_to LIKE ? OR e.reference LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  const sql = `${BASE_QUERY} WHERE ${where.join(" AND ")} ORDER BY e.expense_date DESC, e.id DESC`;

  if (format === "csv") {
    const rows = all<Record<string, unknown>>(sql, params);
    const header = ["expense_date", "category", "description", "amount", "paid_to", "reference"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((rw) =>
        header
          .map((h) => `"${String(rw[h as keyof typeof rw] ?? "").replace(/"/g, '""')}"`)
          .join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="expenses.csv"` },
    });
  }

  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(200, parseIntDef(p.get("page_size"), 20));
  const total = (get<{ n: number }>(`SELECT COUNT(*) n FROM expenses e WHERE ${where.join(" AND ")}`, params)?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return ok({ rows, total, page, pages: Math.ceil(total / pageSize) });
}

interface ExpenseInput {
  category: ExpenseCategory;
  description: string;
  amount: number;
  expense_date: string;
  paid_to?: string;
  reference?: string;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/expenses — record an expense (offline idempotent via client_uuid). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "expenses.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as ExpenseInput;

  const category = String(body.category ?? "");
  const description = String(body.description ?? "").trim();
  const amount = Math.round(Number(body.amount) * 100) / 100;
  const expenseDate = String(body.expense_date ?? "");
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;

  if (!description || !CATEGORIES.includes(category as ExpenseCategory)) return fail("bad_request", 400, "missing_fields");
  if (!Number.isFinite(Number(body.amount)) || amount <= 0) return fail("bad_request", 400, "invalid_amount");
  if (!dateRe.test(expenseDate)) return fail("bad_request", 400, "invalid_date");

  // idempotency (offline replay) — unique column + sync_log like the payments exemplar
  if (body.clientUuid) {
    const dupRow = get<{ id: number }>("SELECT id FROM expenses WHERE client_uuid = ?", [body.clientUuid]);
    if (dupRow) return ok({ duplicate: true, id: dupRow.id });
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const res = run(
    `INSERT INTO expenses (category, description, amount, expense_date, paid_to, reference, recorded_by, client_uuid, is_demo, school_id)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      category,
      description,
      amount,
      expenseDate,
      body.paid_to ? String(body.paid_to) : null,
      body.reference ? String(body.reference) : null,
      user.id,
      body.clientUuid ?? null,
      user.is_demo ? 1 : 0,
      SID,
    ]
  );
  const id = Number(res.lastInsertRowid);

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "expenses", "create", "applied", id]);
  }
  auditLog(user.id, "create", "expense", id, { category, amount, expense_date: expenseDate });
  return ok({ id }, 201);
}
