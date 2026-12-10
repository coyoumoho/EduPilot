import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const TYPES = ["registration", "tuition", "transport", "canteen", "supplies", "other"] as const;
type FeeType = (typeof TYPES)[number];

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/** GET /api/fee-structures/[id] — single fee structure. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "fees.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const row = get<Record<string, unknown>>(
    `SELECT fs.*, y.name year_name, gl.name level_name
     FROM fee_structures fs
     LEFT JOIN academic_years y ON y.id = fs.academic_year_id
     LEFT JOIN grade_levels gl ON gl.id = fs.grade_level_id
     WHERE fs.id = ? AND fs.school_id = ?`,
    [id, SID]
  );
  if (!row) return fail("not_found", 404); // missing OR another school's
  return ok({ fee: row });
}

/** PATCH /api/fee-structures/[id] — update (conflict-aware, offline idempotent). */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "fees.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as Record<string, unknown>;
  const current = get<{ updated_at: string }>("SELECT updated_at FROM fee_structures WHERE id = ? AND school_id = ?", [id, SID]);
  if (!current) return fail("not_found", 404); // missing OR another school's

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  if ("name" in body && body.name !== undefined && String(body.name).trim()) {
    sets.push("name = ?");
    values.push(String(body.name).trim());
  }
  if ("type" in body && body.type !== undefined && TYPES.includes(String(body.type) as FeeType)) {
    sets.push("type = ?");
    values.push(String(body.type));
  }
  if ("amount" in body && body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) return fail("bad_request", 400, "invalid_amount");
    sets.push("amount = ?");
    values.push(amount);
  }
  if ("grade_level_id" in body && body.grade_level_id !== undefined) {
    const levelId = Number(body.grade_level_id) || null;
    // tenant: a client-chosen level must belong to the session school
    if (levelId && !get("SELECT id FROM grade_levels WHERE id = ? AND school_id = ?", [levelId, SID])) {
      return fail("not_found", 404, "grade_level_not_found");
    }
    sets.push("grade_level_id = ?");
    values.push(levelId);
  }
  if ("recurring" in body && body.recurring !== undefined) {
    sets.push("recurring = ?");
    values.push(body.recurring ? 1 : 0);
  }
  if ("active" in body && body.active !== undefined) {
    sets.push("active = ?");
    values.push(body.active ? 1 : 0);
  }
  if ("academic_year_id" in body && body.academic_year_id !== undefined && Number(body.academic_year_id)) {
    const yearId = Number(body.academic_year_id);
    // tenant: a client-chosen year must belong to the session school
    if (!get("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [yearId, SID])) {
      return fail("not_found", 404, "year_not_found");
    }
    sets.push("academic_year_id = ?");
    values.push(yearId);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE fee_structures SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?)",
      [user.id, body.clientUuid, "fee_structures", "update", "applied", id]);
  }
  auditLog(user.id, "update", "fee_structure", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** DELETE /api/fee-structures/[id] — deactivate (never hard delete). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "fees.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const current = get<{ name: string; active: number }>(
    "SELECT name, active FROM fee_structures WHERE id = ? AND school_id = ?",
    [id, SID]
  );
  if (!current) return fail("not_found", 404); // missing OR another school's
  if (current.active) {
    run("UPDATE fee_structures SET active = 0 WHERE id = ? AND school_id = ?", [id, SID]);
    auditLog(user.id, "archive", "fee_structure", id, { name: current.name });
  }
  return ok({ id, active: 0 });
}
