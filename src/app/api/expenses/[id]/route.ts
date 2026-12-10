import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = ["salary", "rent", "electricity", "water", "supplies", "maintenance", "transport", "other"] as const;
type ExpenseCategory = (typeof CATEGORIES)[number];

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/** GET /api/expenses/[id] — single expense. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "expenses.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const expense = get("SELECT * FROM expenses WHERE id = ? AND school_id = ?", [id, SID]);
  if (!expense) return fail("not_found", 404); // missing OR another school's
  return ok({ expense });
}

/**
 * PATCH /api/expenses/[id] — correct an expense (conflict-aware).
 * Expenses are never deleted; corrections are made by new entries or edits
 * while the audit trail records the change.
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "expenses.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as Record<string, unknown>;
  const current = get<{ updated_at: string }>("SELECT updated_at FROM expenses WHERE id = ? AND school_id = ?", [id, SID]);
  if (!current) return fail("not_found", 404); // missing OR another school's

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  if ("category" in body && body.category !== undefined && CATEGORIES.includes(String(body.category) as ExpenseCategory)) {
    sets.push("category = ?");
    values.push(String(body.category));
  }
  if ("description" in body && body.description !== undefined && String(body.description).trim()) {
    sets.push("description = ?");
    values.push(String(body.description).trim());
  }
  if ("amount" in body && body.amount !== undefined) {
    const amount = Math.round(Number(body.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0) return fail("bad_request", 400, "invalid_amount");
    sets.push("amount = ?");
    values.push(amount);
  }
  if ("expense_date" in body && body.expense_date !== undefined) {
    const d = String(body.expense_date);
    if (!DATE_RE.test(d)) return fail("bad_request", 400, "invalid_date");
    sets.push("expense_date = ?");
    values.push(d);
  }
  if ("paid_to" in body && body.paid_to !== undefined) {
    sets.push("paid_to = ?");
    values.push(body.paid_to ? String(body.paid_to) : null);
  }
  if ("reference" in body && body.reference !== undefined) {
    sets.push("reference = ?");
    values.push(body.reference ? String(body.reference) : null);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE expenses SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?)",
      [user.id, body.clientUuid, "expenses", "update", "applied", id]);
  }
  auditLog(user.id, "update", "expense", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** Expenses are corrected by new entries only — no DELETE handler on purpose. */
