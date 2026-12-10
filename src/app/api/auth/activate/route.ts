import { NextRequest, NextResponse } from "next/server";
import { hashPassword, auditLog } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { invitationCode } from "@/lib/accounts";

/** Parse either an ISO string or a SQLite datetime('now') value. */
function parseWhen(v: string): number | null {
  const t = Date.parse(v);
  if (!Number.isNaN(t)) return t;
  const t2 = Date.parse(`${v.replace(" ", "T")}Z`);
  return Number.isNaN(t2) ? null : t2;
}

/**
 * POST /api/auth/activate — public endpoint used from /activate to consume a
 * setup link / invitation code / QR activation card. One-time tokens only;
 * pending accounts become active once the user sets a password.
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { token?: string; password?: string };
    const password = body.password ?? "";
    if (password.length < 6) return fail("weak_password", 400, "password_too_short");

    const token = (body.token ?? "").trim();
    if (!token) return fail("bad_request", 400, "missing_token");

    // direct token lookup (setup_link / qr_card / invitation_code raw token)
    let inv = get<{ id: number; user_id: number; kind: string; status: string; expires_at: string }>(
      "SELECT id, user_id, kind, status, expires_at FROM invitations WHERE token = ?",
      [token]
    );

    // human-usable code lookup (EDU-XXXX-XXXX) for invitation_code kind
    if (!inv && /^[Ee][Dd][Uu]-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}$/.test(token)) {
      const pending = (
        await import("@/lib/db").then((m) =>
          m.all<{ id: number; user_id: number; kind: string; status: string; expires_at: string; token: string }>(
            "SELECT id, user_id, kind, status, expires_at, token FROM invitations WHERE kind = 'invitation_code' AND status = 'pending' ORDER BY id DESC LIMIT 200"
          )
        )
      );
      const normalized = token.toUpperCase();
      inv = pending.find((p) => invitationCode(p.token) === normalized) ?? undefined;
    }

    if (!inv) return fail("not_found", 404, "invalid_token");
    if (inv.status !== "pending") {
      const code = inv.status === "revoked" ? "invitation_revoked" : inv.status === "activated" ? "invitation_used" : "invitation_expired";
      return fail(code, 410, code);
    }
    const exp = parseWhen(inv.expires_at);
    if (exp === null || Date.now() > exp) {
      run("UPDATE invitations SET status = 'expired' WHERE id = ?", [inv.id]);
      return fail("invitation_expired", 410, "invitation_expired");
    }

    const target = get<{ id: number; username: string; status: string }>(
      "SELECT id, username, status FROM users WHERE id = ?",
      [inv.user_id]
    );
    if (!target) return fail("not_found", 404, "user_not_found");

    run(
      // the user has just chosen their OWN password through the activation link —
      // unlike admin-handed temp passwords, no further forced change is needed.
      "UPDATE users SET password_hash = ?, must_change_password = 0, status = CASE WHEN status = 'pending' THEN 'active' ELSE status END, active = 1, updated_at = datetime('now') WHERE id = ?",
      [hashPassword(password), target.id]
    );
    run("UPDATE invitations SET status = 'activated', used_at = datetime('now') WHERE id = ?", [inv.id]);
    auditLog(target.id, "activate_account", "user", target.id, { invitation: inv.id, kind: inv.kind });

    return ok({ username: target.username, activated: true });
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}
