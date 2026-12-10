import { NextRequest, NextResponse } from "next/server";
import { verifyPassword, createSession, sessionCookie, auditLog, recordLoginAttempt, loginBlocked } from "@/lib/auth";
import { get, run } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { schoolAccessBlocked } from "@/lib/subscription";

export async function POST(req: NextRequest) {
  try {
    const { username, password } = (await req.json()) as { username?: string; password?: string };
    if (!username || !password) {
      return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
    }
    const name = username.trim();
    const ip = req.headers.get("x-forwarded-for") ?? null;

    // login rate limiting (Phase 12): 5 failures per username within 10 minutes
    if (loginBlocked(name)) {
      return NextResponse.json({ ok: false, code: "too_many_attempts" }, { status: 429 });
    }

    let user = get<{
      id: number;
      username: string;
      password_hash: string;
      role: string;
      full_name: string;
      active: number;
      status: string;
      must_change_password: number;
      school_id: number;
    }>(
      "SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id FROM users WHERE username = ?",
      [name]
    );

    // Upgrade 0005 — the platform Super Admin signs in with its email
    // address (also works as a username). The fallback resolves an account by
    // its UNIQUE-ENOUGH email only when the username lookup missed, and an
    // ambiguous email (several accounts) never logs in.
    if (!user) {
      const byEmail = get<{
        id: number;
        username: string;
        password_hash: string;
        role: string;
        full_name: string;
        active: number;
        status: string;
        must_change_password: number;
        school_id: number;
      }>("SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id FROM users WHERE lower(email) = lower(?) LIMIT 2", [name]);
      const dup = get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE lower(email) = lower(?)", [name]);
      if (byEmail && (dup?.n ?? 0) === 1) user = byEmail;
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "invalid_credentials" }, { status: 401 });
    }
    if (!user.active || user.status === "suspended" || user.status === "inactive") {
      recordLoginAttempt(name, ip, false);
      const code = user.status === "suspended" ? "account_suspended" : "account_disabled";
      return NextResponse.json({ ok: false, code }, { status: 403 });
    }
    if (user.status === "pending") {
      // accounts created with a setup link / invitation code have no usable password yet
      return NextResponse.json({ ok: false, code: "account_pending_activation" }, { status: 403 });
    }

    // Subscription enforcement (upgrade 0005): a school suspended or archived
    // by the Platform Super Admin refuses logins for all of its accounts. The
    // Super Admin account itself is exempt.
    if (user.role !== "super_admin" && schoolAccessBlocked(user.school_id ?? 1)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "school_suspended" }, { status: 403 });
    }

    recordLoginAttempt(name, ip, true);
    // a successful login clears the failure counter for that username
    run("DELETE FROM login_attempts WHERE username = ? AND success = 0", [name]);
    run("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", [user.id]);
    const { token, expires } = createSession(user.id);
    auditLog(user.id, "login", "user", user.id, { username: user.username }, ip ?? undefined);

    const res = NextResponse.json({
      ok: true,
      data: {
        role: user.role,
        full_name: user.full_name,
        // Phase 2 — first-login forced password change: the portal is off-limits
        // (server-enforced in guard()) until the user sets their own password.
        must_change_password: !!user.must_change_password,
        redirect: user.must_change_password ? "/change-password" : portalPath(user.role),
      },
    });
    res.cookies.set(sessionCookie(token, expires));
    return res;
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}

function portalPath(role: string): string {
  if (role === "teacher") return "/teacher/dashboard";
  if (role === "parent") return "/parent/dashboard";
  // the single platform Super Admin lands on its own console
  if (role === "super_admin") return "/owner/dashboard";
  return "/admin/dashboard";
}

// keep settings import used for linters that demand side-effect-free imports
void getSettings;
