import { NextRequest, NextResponse } from "next/server";
import { auth, hashPassword, verifyPassword, auditLog } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get, all, run } from "@/lib/db";

/**
 * Self-service profile endpoints — available to EVERY signed-in role
 * (super_admin, admin, teacher, parent). Users can only ever edit their
 * OWN row here: the user id comes from the session, never from the body.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LinkedInfo {
  type: "teacher" | "parent";
  first_name: string;
  last_name: string;
}

function linkedRecord(teacherId: number | null, parentId: number | null): LinkedInfo | null {
  if (teacherId) {
    const t = get<{ first_name: string; last_name: string }>(
      "SELECT first_name, last_name FROM teachers WHERE id = ?", [teacherId]
    );
    if (t) return { type: "teacher", first_name: t.first_name, last_name: t.last_name };
  }
  if (parentId) {
    const p = get<{ first_name: string; last_name: string }>(
      "SELECT first_name, last_name FROM parents WHERE id = ?", [parentId]
    );
    if (p) return { type: "parent", first_name: p.first_name, last_name: p.last_name };
  }
  return null;
}

export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const lastLogin = get<{ last_login_at: string }>(
    "SELECT last_login_at FROM audit_logs a JOIN users u ON u.id = a.user_id WHERE a.action='login' AND a.user_id=? AND a.created_at < u.last_login_at ORDER BY a.id DESC LIMIT 1",
    [user.id]
  );
  const sessions = all<{ token: string; created_at: string; expires_at: string }>(
    "SELECT token, created_at, expires_at FROM sessions WHERE user_id=? AND expires_at > datetime('now')",
    [user.id]
  ).map((s) => ({ ...s, token: s.token.slice(0, 8) + "…" }));
  return ok({
    user: {
      username: user.username,
      role: user.role,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
    },
    linked: linkedRecord(user.teacher_id, user.parent_id),
    lastLogin: lastLogin?.last_login_at ?? null,
    sessions,
  });
}

/**
 * PATCH /api/profile — update own display name / email / phone.
 * - full_name: required (1–100 chars after trim)
 * - email / phone: optional; empty string clears them on the account row
 * - when the account is linked to a teacher/parent directory record, provided
 *   (non-empty) email/phone values and a ≥2-word full name are synced to it,
 *   so the school directory stays consistent with the account profile.
 */
export async function PATCH(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const body = (await req.json().catch(() => null)) as
    | { full_name?: string; email?: string; phone?: string }
    | null;
  if (!body || typeof body.full_name !== "string") return fail("bad_request", 400, "missing_fields");

  const name = body.full_name.trim();
  if (!name) return fail("bad_request", 400, "missing_fields");
  if (name.length > 100) return fail("bad_request", 400, "name_too_long");

  const emailVal = typeof body.email === "string" && body.email.trim() ? body.email.trim() : null;
  const phoneVal = typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : null;
  if (emailVal && !EMAIL_RE.test(emailVal)) return fail("profile.invalidEmail", 400, "invalid_email");
  if (emailVal && emailVal.length > 190) return fail("bad_request", 400, "email_too_long");
  if (phoneVal && phoneVal.length > 30) return fail("bad_request", 400, "phone_too_long");

  run(
    "UPDATE users SET full_name = ?, email = ?, phone = ?, updated_at = datetime('now') WHERE id = ?",
    [name, emailVal, phoneVal, user.id]
  );

  // Keep the linked directory record (teacher/parent) in sync where possible.
  const words = name.split(/\s+/).filter(Boolean);
  const splittable = words.length >= 2;
  if (user.teacher_id) {
    if (splittable) {
      run(
        "UPDATE teachers SET first_name = ?, last_name = ?, email = COALESCE(?, email), phone = COALESCE(?, phone) WHERE id = ?",
        [words.slice(0, -1).join(" "), words[words.length - 1], emailVal, phoneVal, user.teacher_id]
      );
    } else {
      run(
        "UPDATE teachers SET email = COALESCE(?, email), phone = COALESCE(?, phone) WHERE id = ?",
        [emailVal, phoneVal, user.teacher_id]
      );
    }
  } else if (user.parent_id) {
    if (splittable) {
      run(
        "UPDATE parents SET first_name = ?, last_name = ?, email = COALESCE(?, email), phone = COALESCE(?, phone) WHERE id = ?",
        [words.slice(0, -1).join(" "), words[words.length - 1], emailVal, phoneVal, user.parent_id]
      );
    } else {
      run(
        "UPDATE parents SET email = COALESCE(?, email), phone = COALESCE(?, phone) WHERE id = ?",
        [emailVal, phoneVal, user.parent_id]
      );
    }
  }

  auditLog(user.id, "profile_update", "user", user.id, { full_name: name, email_set: !!emailVal, phone_set: !!phoneVal });

  return ok({
    user: { username: user.username, role: user.role, full_name: name, email: emailVal, phone: phoneVal },
    linked: linkedRecord(user.teacher_id, user.parent_id),
  });
}

/** POST /api/profile — change own password (current password required). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const { current_password, new_password } = (await req.json()) as { current_password?: string; new_password?: string };
  if (!current_password || !new_password) return fail("bad_request", 400, "missing_fields");
  if (new_password.length < 6) return fail("weak_password", 400, "password >= 6");
  const row = get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", [user.id]);
  if (!row || !verifyPassword(current_password, row.password_hash)) return fail("invalid_credentials", 401);
  run("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?", [hashPassword(new_password), user.id]);
  auditLog(user.id, "password_change", "user", user.id);
  return ok({});
}
