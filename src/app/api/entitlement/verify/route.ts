import { NextRequest, NextResponse } from "next/server";
import { verifyPassword, recordLoginAttempt, loginBlocked, auditLog } from "@/lib/auth";
import { get, run } from "@/lib/db";
import { schoolAccessBlocked } from "@/lib/subscription";
import { signEntitlement, publicKeyPem } from "@/lib/entitlement";

/**
 * Backend-side entitlement issuance (upgrade 0006).
 *
 * The desktop app calls this on the FIRST login of a device when a remote
 * backend is configured (EDUPILOT_REMOTE_URL / remote-url.txt): the
 * credentials are verified against THIS backend's users, and only
 * Super-Admin-provisioned, active accounts receive a signed entitlement
 * token — the exact same verdict /api/auth/login would produce, plus the
 * Ed25519 signature the device verifies and caches encrypted.
 */
interface VerifyUser {
  id: number;
  username: string;
  password_hash: string;
  role: string;
  full_name: string;
  email: string | null;
  active: number;
  status: string;
  must_change_password: number;
  school_id: number;
  is_demo: number;
  perm_profile: string | null;
}

const USER_COLS =
  "id, username, password_hash, role, full_name, email, active, status, must_change_password, school_id, is_demo, perm_profile";

export async function POST(req: NextRequest) {
  try {
    const { username, password, deviceId } = (await req.json()) as { username?: string; password?: string; deviceId?: string };
    if (!username || !password) {
      return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
    }
    const name = username.trim();
    const ip = req.headers.get("x-forwarded-for") ?? null;

    if (loginBlocked(name)) {
      return NextResponse.json({ ok: false, code: "too_many_attempts" }, { status: 429 });
    }

    let user: VerifyUser | undefined = get<VerifyUser>(`SELECT ${USER_COLS} FROM users WHERE username = ?`, [name]);
    if (!user) {
      // email fallback (same rule as /api/auth/login: only when unambiguous)
      const byEmail = get<VerifyUser>(`SELECT ${USER_COLS} FROM users WHERE lower(email) = lower(?) LIMIT 2`, [name]);
      const dup = get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE lower(email) = lower(?)", [name]);
      if (byEmail && (dup?.n ?? 0) === 1) user = byEmail;
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "invalid_credentials" }, { status: 401 });
    }
    // Super-Admin provisioning gate: demo accounts are never provisioned.
    if (user.is_demo) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "demo_disabled" }, { status: 403 });
    }
    if (!user.active || user.status === "suspended" || user.status === "inactive" || user.status === "revoked") {
      recordLoginAttempt(name, ip, false);
      const code =
        user.status === "suspended" ? "account_suspended" : user.status === "revoked" ? "account_revoked" : "account_disabled";
      return NextResponse.json({ ok: false, code }, { status: 403 });
    }
    if (user.status === "pending") {
      return NextResponse.json({ ok: false, code: "account_pending_activation" }, { status: 403 });
    }
    if (user.role !== "super_admin" && schoolAccessBlocked(user.school_id ?? 1)) {
      recordLoginAttempt(name, ip, false);
      return NextResponse.json({ ok: false, code: "school_suspended" }, { status: 403 });
    }

    recordLoginAttempt(name, ip, true);
    run("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", [user.id]);
    const now = new Date().toISOString();
    const token = signEntitlement({
      v: 1,
      userId: user.id,
      username: user.username,
      role: user.role,
      permProfile: user.perm_profile,
      schoolId: user.school_id ?? 1,
      status: "active",
      deviceId: deviceId ?? "",
      issuedAt: now,
      lastVerifiedAt: now,
    });
    auditLog(user.id, "entitlement_issued", "user", user.id, { device: deviceId ?? "" }, ip ?? undefined);

    return NextResponse.json({
      ok: true,
      data: {
        token,
        publicKeyPem: publicKeyPem(), // pinned by the device (trust-on-first-use) to verify offline
        user: {
          id: user.id,
          username: user.username,
          role: user.role,
          full_name: user.full_name,
          email: user.email,
          school_id: user.school_id ?? 1,
          password_hash: user.password_hash, // lets the device self-heal a stale local hash
          status: user.status,
          must_change_password: user.must_change_password,
          is_demo: user.is_demo,
        },
      },
    });
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}
