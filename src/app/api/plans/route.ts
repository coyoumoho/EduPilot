import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";

/** GET /api/plans — all subscription plans (licenses.manage → Platform Owner; readable by admins for display). */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const rows = all(
    "SELECT id, code, name, max_admins, max_teachers, max_parents, max_students, max_devices, is_custom, active, price_note, setup_fee, annual_fee, created_at FROM subscription_plans ORDER BY is_custom, max_teachers"
  );
  return ok({ rows, total: rows.length });
}

interface PlanInput {
  code: string;
  name: string;
  max_admins: number;
  max_teachers: number;
  max_parents: number;
  max_students: number;
  max_devices?: number | null;
  price_note?: string;
  setup_fee?: number;  // MAD, one-time (upgrade 0005, default 500)
  annual_fee?: number; // MAD, per year (upgrade 0005, default 600)
}

/** POST /api/plans — create a CUSTOM plan with any limits (licenses.manage). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "licenses.manage");
  if (denied) return denied;
  const body = (await req.json()) as PlanInput;
  if (!body.name?.trim() || !body.code?.trim()) return fail("bad_request", 400, "missing_fields");
  for (const k of ["max_admins", "max_teachers", "max_parents", "max_students"] as const) {
    const n = Number(body[k]);
    if (!Number.isFinite(n) || n < 0) return fail("bad_request", 400, `invalid_${k}`);
  }
  if (get("SELECT id FROM subscription_plans WHERE code = ?", [body.code.trim()])) return fail("duplicate", 409, "plan_code_exists");
  const setupFee = body.setup_fee !== undefined ? Number(body.setup_fee) : 500;
  const annualFee = body.annual_fee !== undefined ? Number(body.annual_fee) : 600;
  if (!Number.isFinite(setupFee) || setupFee < 0 || !Number.isFinite(annualFee) || annualFee < 0) {
    return fail("bad_request", 400, "invalid_fees");
  }
  run(
    `INSERT INTO subscription_plans (code, name, max_admins, max_teachers, max_parents, max_students, max_devices, is_custom, active, price_note, setup_fee, annual_fee)
     VALUES (?,?,?,?,?,?,?,?,1,?,?,?)`,
    [body.code.trim(), body.name.trim(), Number(body.max_admins), Number(body.max_teachers), Number(body.max_parents), Number(body.max_students),
     body.max_devices != null ? Number(body.max_devices) : null, 1, body.price_note ?? null, setupFee, annualFee]
  );
  const id = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  auditLog(user.id, "create", "plan", id, { code: body.code, limits: { admins: body.max_admins, teachers: body.max_teachers, parents: body.max_parents, students: body.max_students }, setup_fee: setupFee, annual_fee: annualFee });
  return ok({ id }, 201);
}
