import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/** Item-level homework mutations (author or admin).
 *  The handlers accept a LOOSE optional context so that (a) Next's route
 *  validator accepts them for both the item path and the collection path (they
 *  are re-exported by /api/assignments/route.ts) and (b) the offline sync
 *  replay can invoke them with a plain Request — in that case the id is
 *  parsed from the request URL instead of ctx.params. */

type RouteParams = { id: string };
type LooseCtx = { params?: Promise<RouteParams> };

async function idFrom(req: NextRequest, ctx?: LooseCtx): Promise<number> {
  if (ctx?.params) {
    const p = await ctx.params;
    const n = Number(p?.id) || 0;
    if (n) return n;
  }
  const m = /\/api\/assignments\/(\d+)/.exec(req.url || "");
  return m ? Number(m[1]) : 0;
}

interface AssignmentUpdate {
  title?: string;
  description?: string | null;
  assigned_date?: string;
  due_date?: string;
  term_id?: number | null;
  baseUpdatedAt?: string;
  clientUuid?: string;
  deviceId?: string;
}

/** PATCH /api/assignments/:id — update (author or admin, conflict-checked). */
export async function PATCH(req: NextRequest, ctx?: LooseCtx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "homework.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const id = await idFrom(req, ctx);
  const current = get<{ teacher_id: number; updated_at: string; status: string; school_id: number }>(
    "SELECT teacher_id, updated_at, status, school_id FROM assignments WHERE id = ?",
    [id]
  );
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  if (user.role === "teacher" && current.teacher_id !== user.teacher_id) return fail("forbidden", 403);

  const body = (await req.json().catch(() => ({}))) as AssignmentUpdate;

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > body.baseUpdatedAt) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  if (typeof body.title === "string" && body.title.trim()) {
    sets.push("title = ?");
    values.push(body.title.trim().slice(0, 200));
  }
  if ("description" in body) {
    sets.push("description = ?");
    values.push(body.description?.toString().slice(0, 2000) || null);
  }
  if (typeof body.assigned_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.assigned_date)) {
    sets.push("assigned_date = ?");
    values.push(body.assigned_date);
  }
  if (typeof body.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.due_date)) {
    sets.push("due_date = ?");
    values.push(body.due_date);
  }
  if ("term_id" in body) {
    sets.push("term_id = ?");
    values.push(body.term_id ? Number(body.term_id) : null);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE assignments SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "assignments", "update", "applied", id]
    );
  }
  auditLog(user.id, "update", "assignment", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** DELETE /api/assignments/:id — soft archive (status = 'archived'). */
export async function DELETE(req: NextRequest, ctx?: LooseCtx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "homework.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const id = await idFrom(req, ctx);
  const current = get<{ teacher_id: number; status: string; school_id: number }>(
    "SELECT teacher_id, status, school_id FROM assignments WHERE id = ?",
    [id]
  );
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  if (user.role === "teacher" && current.teacher_id !== user.teacher_id) return fail("forbidden", 403);

  const body = (await req.json().catch(() => ({}))) as { clientUuid?: string; deviceId?: string };
  if (body?.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  run("UPDATE assignments SET status = 'archived', updated_at = datetime('now') WHERE id = ? AND school_id = ?", [id, SID]);
  if (body?.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "assignments", "delete", "applied", id]
    );
  }
  auditLog(user.id, "archive", "assignment", id, {});
  return ok({ id, status: "archived" });
}