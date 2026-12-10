import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

interface SubjectPatch {
  code?: string;
  name_en?: string;
  name_fr?: string;
  name_ar?: string;
  coefficient?: number;
  clientUuid?: string;
  deviceId?: string;
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const subjectId = Number(id) || 0;
  const body = (await req.json()) as SubjectPatch;
  const SID = schoolIdOf(user);

  const current = get<{ code: string }>("SELECT code FROM subjects WHERE id = ? AND school_id = ?", [subjectId, SID]);
  if (!current) return fail("not_found", 404);

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  if (body.code !== undefined) {
    const code = String(body.code).trim();
    if (!code) return fail("bad_request", 400, "missing_fields");
    const dup = get<{ id: number }>("SELECT id FROM subjects WHERE code = ? AND id != ? AND school_id = ?", [code, subjectId, SID]);
    if (dup) return fail("duplicate", 409, "subject_code_exists");
    sets.push("code = ?");
    values.push(code);
  }
  for (const f of ["name_en", "name_fr", "name_ar"] as const) {
    const v = body[f];
    if (v !== undefined) {
      if (!String(v).trim()) return fail("bad_request", 400, "missing_fields");
      sets.push(`${f} = ?`);
      values.push(String(v).trim());
    }
  }
  if (body.coefficient !== undefined) {
    const c = Number(body.coefficient);
    if (!Number.isFinite(c) || c <= 0) return fail("bad_request", 400, "invalid_coefficient");
    sets.push("coefficient = ?");
    values.push(c);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE subjects SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, subjectId, SID]);
  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "subjects", "update", "applied", subjectId]
    );
  }
  auditLog(user.id, "update", "subject", subjectId, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id: subjectId });
}

/** DELETE — hard delete allowed ONLY when no grades, assignments,
 *  teacher_assignments or timetable sessions reference the subject. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const subjectId = Number(id) || 0;
  const SID = schoolIdOf(user);

  const current = get<{ code: string }>("SELECT code FROM subjects WHERE id = ? AND school_id = ?", [subjectId, SID]);
  if (!current) return fail("not_found", 404);

  const refs = get<{ n: number }>(
    `SELECT
       (SELECT COUNT(*) FROM grades g WHERE g.subject_id = ?)
       + (SELECT COUNT(*) FROM assignments a WHERE a.subject_id = ?)
       + (SELECT COUNT(*) FROM teacher_assignments ta WHERE ta.subject_id = ?)
       + (SELECT COUNT(*) FROM timetable_sessions ts WHERE ts.subject_id = ?) n`,
    [subjectId, subjectId, subjectId, subjectId]
  );
  if ((refs?.n ?? 0) > 0) return fail("in_use", 409, "subject_in_use");

  run("DELETE FROM subjects WHERE id = ? AND school_id = ?", [subjectId, SID]);
  auditLog(user.id, "delete", "subject", subjectId, { code: current.code });
  return ok({ id: subjectId });
}
