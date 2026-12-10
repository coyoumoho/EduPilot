import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";

/** PATCH /api/invitations/[id] — revoke an invitation (users.manage). */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const id = Number(raw) || 0;
  const inv = get<{ id: number; user_id: number; status: string }>("SELECT id, user_id, status FROM invitations WHERE id = ?", [id]);
  if (!inv) return fail("not_found", 404, "invitation_not_found");
  if (inv.status !== "pending") return fail("bad_request", 400, "invitation_not_pending");

  run("UPDATE invitations SET status = 'revoked' WHERE id = ?", [id]);
  auditLog(user.id, "revoke_invitation", "invitation", id, { user_id: inv.user_id });
  return ok({ id, status: "revoked" });
}
