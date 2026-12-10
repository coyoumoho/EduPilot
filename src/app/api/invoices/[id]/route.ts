import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/** GET /api/invoices/[id] — invoice with items, student and totals. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "invoices.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);

  const invoice = get<Record<string, unknown>>(
    `SELECT i.*, s.first_name, s.last_name, s.name_ar, s.student_no, c.name class_name,
       ROUND((SELECT COALESCE(SUM(it.amount), 0) FROM invoice_items it WHERE it.invoice_id = i.id), 2) total,
       ROUND((SELECT COALESCE(SUM(pa.amount), 0) FROM payment_allocations pa WHERE pa.invoice_id = i.id), 2) paid
     FROM invoices i
     JOIN students s ON s.id = i.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE i.id = ? AND i.school_id = ?`,
    [id, SID]
  );
  if (!invoice) return fail("not_found", 404); // missing OR another school's

  const items = all(
    "SELECT id, label, amount, fee_structure_id FROM invoice_items WHERE invoice_id = ? ORDER BY id",
    [id]
  );
  return ok({ invoice, items, remaining: Math.round((Number(invoice.total) - Number(invoice.paid)) * 100) / 100 });
}

/**
 * PATCH /api/invoices/[id] {action:"void"} — void an invoice.
 * Only unpaid/partial invoices can be voided; financial history is preserved
 * (payments and allocations stay untouched). Invoices are NEVER deleted.
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "invoices.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as { action?: string; clientUuid?: string; deviceId?: string; baseUpdatedAt?: string };

  if (body.action !== "void") return fail("bad_request", 400, "unknown_action");
  const current = get<{ invoice_no: string; status: string; updated_at: string }>(
    "SELECT invoice_no, status, updated_at FROM invoices WHERE id = ? AND school_id = ?",
    [id, SID]
  );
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

  if (current.status !== "unpaid" && current.status !== "partial") {
    return fail("bad_request", 409, "void_not_allowed");
  }

  run("UPDATE invoices SET status = 'void' WHERE id = ? AND school_id = ?", [id, SID]);
  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "invoices", "update", "applied", id]);
  }
  auditLog(user.id, "void", "invoice", id, { invoice_no: current.invoice_no, from_status: current.status });
  return ok({ id, status: "void" });
}

/** Invoices are never deleted — no DELETE handler on purpose. */
