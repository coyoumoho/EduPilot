import { NextRequest, NextResponse } from "next/server";
import { verifyPassword, createSession, sessionCookie, auditLog, recordLoginAttempt, loginBlocked } from "@/lib/auth";
import { get, run } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { schoolAccessBlocked } from "@/lib/subscription";
import { authorizeLogin, provisionFromRemote, isStrict } from "@/lib/entitlement";

export async function POST(req: NextRequest) {
  try {
    const { username, password, deviceId } = (await req.json()) as { username?: string; password?: string; deviceId?: string };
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
      is_demo: number;
    }>(
      "SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id, is_demo FROM users WHERE username = ?",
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
        is_demo: number;
      }>("SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id, is_demo FROM users WHERE lower(email) = lower(?) LIMIT 2", [name]);
      const dup = get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE lower(email) = lower(?)", [name]);
      if (byEmail && (dup?.n ?? 0) === 1) user = byEmail;
    }

    // Upgrade 0006 — strict (remote-backend) deployments authenticate the
    // first login of a device online; an account unknown locally (or a stale
    // local password) is provisioned straight from the backend verdict.
    if (!user || !verifyPassword(password, user.password_hash)) {
      if (isStrict()) {
        const provisioned = await provisionFromRemote(name, password, deviceId ?? "");
        if (provisioned.ok) {
          user = get<{
            id: number;
            username: string;
            password_hash: string;
            role: string;
            full_name: string;
            active: number;
            status: string;
            must_change_password: number;
            school_id: number;
            is_demo: number;
          }>("SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id, is_demo FROM users WHERE id = ?", [provisioned.userId!]) ?? undefined;
        } else if (provisioned.code === "internet_required" && !user) {
          // unknown account + unreachable backend: a first login on this
          // device cannot be authenticated without the backend
          return NextResponse.json({ ok: false, code: "internet_required" }, { status: 403 });
        } else if (provisioned.code && provisioned.code !== "invalid_credentials" && provisioned.code !== "internet_required") {
          recordLoginAttempt(name, ip, false);
          return NextResponse.json({ ok: false, code: provisioned.code }, { status: 403 });
        }
      }
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "invalid_credentials" }, { status: 401 });
    }

    // Upgrade 0006 — re-activation self-healing: a locally revoked account is
    // only final when the backend (authoritative) agrees. If the Super Admin
    // restored the account, the backend verdict reactivates the local row and
    // the login continues normally.
    if (user.status === "revoked" && isStrict()) {
      const restored = await provisionFromRemote(name, password, deviceId ?? "");
      if (restored.ok) {
        user = get<{
          id: number;
          username: string;
          password_hash: string;
          role: string;
          full_name: string;
          active: number;
          status: string;
          must_change_password: number;
          school_id: number;
          is_demo: number;
        }>("SELECT id, username, password_hash, role, full_name, active, status, must_change_password, school_id, is_demo FROM users WHERE id = ?", [restored.userId ?? 0]) ?? undefined;
      } else if (restored.code === "account_revoked" || restored.code === "account_suspended" || restored.code === "school_suspended") {
        recordLoginAttempt(name, ip, false);
        return NextResponse.json({ ok: false, code: restored.code }, { status: 403 });
      }
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "invalid_credentials" }, { status: 401 });
    }
    if (!user.active || user.status === "suspended" || user.status === "inactive" || user.status === "revoked") {
      recordLoginAttempt(name, ip, false);
      const code = user.status === "suspended" ? "account_suspended" : user.status === "revoked" ? "account_revoked" : "account_disabled";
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

    // Upgrade 0006 — the entitlement gate: on the first login of a device a
    // strict deployment demands an online verification against the remote
    // backend (`internet_required` otherwise); afterwards the encrypted,
    // signed entitlement cached locally carries the offline continuity and is
    // probed for revocation whenever connectivity allows. The Platform Super
    // Admin account itself is exempt (it must stay reachable to reactivate).
    if (user.role !== "super_admin") {
      const gate = await authorizeLogin(
        { id: user.id, username: user.username, role: user.role, school_id: user.school_id ?? 1, is_demo: user.is_demo },
        password,
        deviceId ?? ""
      );
      if (!gate.ok) {
        recordLoginAttempt(name, ip, false);
        return NextResponse.json({ ok: false, code: gate.code ?? "entitlement_required" }, { status: 403 });
      }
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
