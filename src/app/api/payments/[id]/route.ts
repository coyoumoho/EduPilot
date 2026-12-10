import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/**
 * GET /api/payments/[id] — full receipt data:
 * payment + paying student + allocations with invoice numbers.
 * Payments are immutable records — no update or delete by design.
 */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "payments.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);

  const payment = get<Record<string, unknown>>(
    `SELECT p.*, s.first_name, s.last_name, s.name_ar, s.student_no, s.class_id, c.name class_name
     FROM payments p
     JOIN students s ON s.id = p.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE p.id = ? AND p.school_id = ?`,
    [id, SID]
  );
  if (!payment) return fail("not_found", 404); // missing OR another school's

  // tenant: allocations are scoped through their parent invoice's school
  const allocations = all(
    `SELECT pa.id, pa.amount, pa.invoice_id, i.invoice_no, i.period, i.status
     FROM payment_allocations pa
     JOIN invoices i ON i.id = pa.invoice_id AND i.school_id = ?
     WHERE pa.payment_id = ?
     ORDER BY pa.id`,
    [SID, id]
  );

  return ok({ payment, allocations });
}
