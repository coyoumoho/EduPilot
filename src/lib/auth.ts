import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { db, get, run, tx } from "./db";
import { schoolAccessBlocked } from "./subscription";

export const SESSION_COOKIE = "edupilot_session";
const SESSION_DAYS = 30;

export type Role = "super_admin" | "admin" | "teacher" | "parent";

export interface AuthUser {
  id: number;
  username: string;
  role: Role;
  full_name: string;
  email: string | null;
  phone: string | null;
  teacher_id: number | null;
  parent_id: number | null;
  must_change_password: boolean;
  active: number;
  is_demo: number;
  school_id: number;
  status: string;
  perm_profile: string | null;
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

export function newToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function createSession(userId: number): { token: string; expires: string } {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  run("INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)", [token, userId, expires]);
  return { token, expires };
}

export function destroySession(token: string): void {
  run("DELETE FROM sessions WHERE token = ?", [token]);
}

/** Resolve the current user from the session cookie (await cookies() in Next 16). */
export async function auth(): Promise<AuthUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = get<{ token: string; expires_at: string; user_id: number }>(
    "SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')",
    [token]
  );
  if (!row) return null;
  const u = get<AuthUser>(
    "SELECT id, username, role, full_name, email, phone, teacher_id, parent_id, must_change_password, active, is_demo, school_id, status, perm_profile FROM users WHERE id = ?",
    [row.user_id]
  );
  if (!u || !u.active || u.is_demo) return null;
  // Upgrade 0006 — `revoked` is the Super Admin kill-switch status written by
  // the entitlement layer when the backend reports the account revoked.
  if (u.status === "suspended" || u.status === "inactive" || u.status === "revoked") return null;
  // Subscription enforcement (upgrade 0005): a school suspended by the
  // Platform Super Admin loses its access entirely — live sessions stop
  // resolving, so every API is off-limits until the school is reactivated.
  // The Super Admin itself is exempt so the owner console stays reachable.
  if (u.role !== "super_admin" && schoolAccessBlocked(u.school_id ?? 1)) return null;
  return u;
}

export function sessionCookie(token: string, expires: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(expires),
  };
}

/** Signup/login helpers with audit logging. School_id is resolved from the acting user so every audit row records WHICH school the action belongs to (Phase 6). */
export function auditLog(userId: number | null, action: string, entity?: string, entityId?: number, details?: unknown, ip?: string, schoolId?: number): void {
  let school = schoolId ?? null;
  if (school == null && userId != null) {
    school = get<{ school_id: number }>("SELECT school_id FROM users WHERE id = ?", [userId])?.school_id ?? null;
  }
  run(
    "INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip, school_id) VALUES (?,?,?,?,?,?,?)",
    [userId, action, entity ?? null, entityId ?? null, details ? JSON.stringify(details) : null, ip ?? null, school]
  );
}

/** Sequential document numbers (student_no, receipt_no, invoice_no...). */
export function nextNumber(name: string, prefix: string, width = 5): string {
  return tx(() => {
    const row = get<{ next: number }>("SELECT next FROM counters WHERE name = ?", [name]);
    const n = row?.next ?? 1;
    if (row) run("UPDATE counters SET next = next + 1 WHERE name = ?", [name]);
    else run("INSERT INTO counters (name, next) VALUES (?, 2)", [name]);
    return `${prefix}${String(n).padStart(width, "0")}`;
  });
}

// ---------------------------------------------------------------- login rate limiting
const MAX_LOGIN_FAILURES = 5;
const LOGIN_WINDOW_MIN = 10;

/** Record a login attempt result. */
export function recordLoginAttempt(username: string, ip: string | null, success: boolean): void {
  run("INSERT INTO login_attempts (username, ip, success) VALUES (?,?,?)", [username.trim(), ip, success ? 1 : 0]);
}

/** True when the username is temporarily blocked by too many recent failures. */
export function loginBlocked(username: string): boolean {
  const row = get<{ n: number }>(
    "SELECT COUNT(*) n FROM login_attempts WHERE username = ? AND success = 0 AND created_at > datetime(?, ?)",
    [username.trim(), "now", `-${LOGIN_WINDOW_MIN} minutes`]
  );
  return (row?.n ?? 0) >= MAX_LOGIN_FAILURES;
}
