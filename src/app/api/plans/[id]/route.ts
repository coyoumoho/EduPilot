import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";

/**
 * PATCH /api/plans/[id] — modify plan limits WITHOUT code changes (Phase 6).
 * The Platform Owner can tune any limit of any plan (including STARTER /
 * STANDARD / PROFESSIONAL) or deactivate it.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "licenses.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const id = Number(raw) || 0;
  const plan = get<{ id: number; code: string }>("SELECT id, code FROM subscription_plans WHERE id = ?", [id]);
  if (!plan) return fail("not_found", 404, "plan_not_found");
  const body = (await req.json()) as Record<string, unknown>;

  const sets: string[] = [];
  const values: unknown[] = [];
  for (const k of ["max_admins", "max_teachers", "max_parents", "max_students"] as const) {
    if (body[k] !== undefined) {
      const n = Number(body[k]);
      if (!Number.isFinite(n) || n < 0) return fail("bad_request", 400, `invalid_${k}`);
      sets.push(`${k} = ?`); values.push(Math.floor(n));
    }
  }
  if (body.max_devices !== undefined) {
    sets.push("max_devices = ?"); values.push(body.max_devices === null || body.max_devices === "" ? null : Number(body.max_devices));
  }
  if (typeof body.name === "string" && body.name.trim()) { sets.push("name = ?"); values.push(body.name.trim()); }
  if (typeof body.price_note === "string") { sets.push("price_note = ?"); values.push(body.price_note || null); }
  // MAD pricing (upgrade 0005): 500 setup + 600 annual defaults are editable
  for (const k of ["setup_fee", "annual_fee"] as const) {
    if (body[k] !== undefined) {
      const n = Number(body[k]);
      if (!Number.isFinite(n) || n < 0) return fail("bad_request", 400, `invalid_${k}`);
      sets.push(`${k} = ?`); values.push(n);
    }
  }
  if (body.active !== undefined) { sets.push("active = ?"); values.push(body.active ? 1 : 0); }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  sets.push("updated_at = datetime('now')");
  run(`UPDATE subscription_plans SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
  auditLog(user.id, "update", "plan", id, { code: plan.code, fields: sets.map((s) => s.split("=")[0]) });
  return ok({ id });
}
