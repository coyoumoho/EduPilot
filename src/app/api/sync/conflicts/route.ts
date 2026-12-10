import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/sync/conflicts — conflicts requiring attention.
 * Regular users see their own pending conflicts; admins/super_admins see
 * their SCHOOL's conflicts (users of the acting school).
 *
 * POST /api/sync/conflicts — { entity, client_uuid, mode: "keep_server"|"keep_client" }
 * records how a conflict was resolved (the client flow sends this when the
 * user chooses to keep the server version or to force their own). Only the
 * conflict's owner — or an admin of the same school — may resolve it.
 */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const SID = schoolIdOf(user);
  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const rows = all(
    `SELECT c.id, c.user_id, c.entity, c.client_uuid, c.client_payload, c.server_version, c.status, c.device_id, c.created_at, c.resolved_at
     FROM sync_conflicts c LEFT JOIN users u ON u.id = c.user_id
     ${isAdmin ? "WHERE u.school_id = ?" : "WHERE c.user_id = ?"}
     ORDER BY CASE c.status WHEN 'pending' THEN 0 ELSE 1 END, c.created_at DESC LIMIT 100`,
    isAdmin ? [SID] : [user.id]
  );
  return ok({ conflicts: rows });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);
  const isAdmin = user.role === "admin" || user.role === "super_admin";

  const body = (await req.json().catch(() => null)) as
    | { entity?: string; client_uuid?: string; mode?: string }
    | null;
  if (!body?.entity || !body?.client_uuid || (body.mode !== "keep_server" && body.mode !== "keep_client")) {
    return fail("bad_request", 400, "invalid_resolution");
  }

  // tenant scoping: own conflict, or (admins) a conflict of the same school
  const existing = get<{ id: number }>(
    `SELECT c.id FROM sync_conflicts c LEFT JOIN users u ON u.id = c.user_id
     WHERE c.entity = ? AND c.client_uuid = ? AND (c.user_id = ? ${isAdmin ? "OR u.school_id = ?" : ""})`,
    isAdmin ? [body.entity, body.client_uuid, user.id, SID] : [body.entity, body.client_uuid, user.id]
  );
  if (!existing) return fail("not_found", 404);
  run("UPDATE sync_conflicts SET status = ?, resolved_at = datetime('now') WHERE id = ?", [
    body.mode === "keep_server" ? "kept_server" : "kept_client",
    existing.id,
  ]);
  return ok({ resolved: true, mode: body.mode });
}
