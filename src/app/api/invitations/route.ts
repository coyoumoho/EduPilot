import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { createInvitation, invitationCode, activationUrl, publicOrigin } from "@/lib/accounts";

/**
 * Invitation management (Phase 4). Tokens are unique random 256-bit values,
 * expire after 7 days, are single-use, revocable, and tracked with the
 * status machine pending → activated | expired | revoked.
 */

/** GET /api/invitations?status= — list invitations (users.manage). */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const status = req.nextUrl.searchParams.get("status") ?? "";
  const rows = all(
    `SELECT i.id, i.token, i.kind, i.status, i.expires_at, i.used_at, i.created_at,
       u.username, u.full_name, u.role user_role, u.id user_id
     FROM invitations i JOIN users u ON u.id = i.user_id
     ${status ? "WHERE i.status = ?" : ""} ORDER BY i.id DESC LIMIT 200`,
    status ? [status] : []
  );
  return ok({ rows, total: rows.length });
}

interface InviteInput {
  user_id: number;
  kind?: "setup_link" | "invitation_code" | "qr_card";
  days?: number;
}

/** POST /api/invitations — issue a new invitation for an existing account (users.manage). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;

  const body = (await req.json()) as InviteInput;
  const target = get<{ id: number; username: string; school_id: number; status: string }>(
    "SELECT id, username, school_id, status FROM users WHERE id = ?",
    [Number(body.user_id) || 0]
  );
  if (!target) return fail("not_found", 404, "user_not_found");

  // revoke any previous pending invitations for this user (one live token per user)
  run("UPDATE invitations SET status = 'revoked' WHERE user_id = ? AND status = 'pending'", [target.id]);

  const kind = body.kind ?? "setup_link";
  const inv = createInvitation(target.id, target.school_id ?? 1, kind, user.id);
  auditLog(user.id, "invite", "user", target.id, { kind, expires_at: inv.expiresAt });

  return ok({
    user_id: target.id,
    username: target.username,
    kind,
    token: inv.token,
    code: kind === "invitation_code" ? invitationCode(inv.token) : undefined,
    url: activationUrl(inv.token, publicOrigin(req.headers)),
    expires_at: inv.expiresAt,
  }, 201);
}
