import { NextRequest } from "next/server";
import { auth, auditLog, hashPassword } from "@/lib/auth";
import { ok, fail, guard, canManageAdmins, PERM_PROFILES } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { createInvitation, invitationCode, activationUrl, publicOrigin } from "@/lib/accounts";
import { clearEntitlement } from "@/lib/entitlement";

type Ctx = { params: Promise<{ id: string }> };

interface UserPatch {
  active?: boolean;
  status?: "active" | "suspended" | "inactive" | "revoked";
  full_name?: string;
  email?: string;
  phone?: string;
  perm_profile?: string | null;
  action?: "reset_password" | "setup_link" | "invitation_code" | "qr_card";
  password?: string;
  baseUpdatedAt?: string;
  clientUuid?: string;
}

const STATUSES = new Set(["active", "suspended", "inactive", "revoked"]);

/**
 * PATCH /api/users/[id] — account lifecycle + credential management.
 * Perm users.manage. Actions:
 *   reset_password  — set a new temporary password (forced change at next login)
 *   setup_link | invitation_code | qr_card — issue a fresh activation token
 * Statuses: active | suspended | inactive | revoked (0006: `revoked` is the
 * Super Admin kill-switch — it also deletes the user's live sessions and
 * cached entitlements so every device of that account locks immediately).
 */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const id = Number(raw) || 0;
  const body = (await req.json()) as UserPatch;
  const current = get<{ id: number; active: number; username: string; school_id: number; status: string; role: string; perm_profile: string | null }>(
    "SELECT id, active, username, school_id, status, role, perm_profile FROM users WHERE id = ?",
    [id]
  );
  if (!current) return fail("not_found", 404);
  // cross-school protection: only the Platform Owner may touch another school's accounts
  if (user.role !== "super_admin" && current.school_id !== user.school_id) {
    return fail("forbidden", 403, "cross_school_access");
  }
  // Phase 3 — administrator accounts (role/perm changes, suspension, resets)
  // are managed by the School Owner or the Platform only, so an ordinary
  // administrator can never revoke or escalate a peer administrator.
  if (current.role === "admin" || current.role === "super_admin") {
    if (!canManageAdmins(user)) return fail("admins_managed_by_owner", 403);
    if (current.role === "super_admin" && user.role !== "super_admin") return fail("platform_managed", 403);
  }

  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // ---------------- credential actions ----------------
  if (body.action === "reset_password") {
    const password = body.password ?? "";
    if (password.length < 6) return fail("weak_password", 400, "password_too_short");
    run("UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = datetime('now') WHERE id = ?", [hashPassword(password), id]);
    auditLog(user.id, "reset_password", "user", id, { username: current.username });
    return ok({ id });
  }

  if (body.action === "setup_link" || body.action === "invitation_code" || body.action === "qr_card") {
    // revoke previous pending invitations, then issue a fresh single-use token
    run("UPDATE invitations SET status = 'revoked' WHERE user_id = ? AND status = 'pending'", [id]);
    const inv = createInvitation(id, current.school_id ?? 1, body.action, user.id);
    auditLog(user.id, "invite", "user", id, { kind: body.action, username: current.username });
    return ok({
      id,
      kind: body.action,
      token: inv.token,
      code: body.action === "invitation_code" ? invitationCode(inv.token) : undefined,
      url: activationUrl(inv.token, publicOrigin(req.headers)),
      expires_at: inv.expiresAt,
    });
  }
  if (body.action) return fail("bad_request", 400, "unknown_action");

  // ---------------- account lifecycle ----------------
  const sets: string[] = [];
  const values: unknown[] = [];

  if (typeof body.active === "boolean") {
    if (!body.active && id === user.id) return fail("users.cannotDeactivateSelf", 403);
    sets.push("active = ?");
    values.push(body.active ? 1 : 0);
    if (body.active) {
      sets.push("status = CASE WHEN status IN ('inactive') THEN 'active' ELSE status END");
    } else if (!body.status) {
      sets.push("status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'inactive' END");
    }
  }

  if (body.status && STATUSES.has(body.status)) {
    if (body.status !== "active" && id === user.id) return fail("users.cannotDeactivateSelf", 403);
    sets.push("status = ?");
    values.push(body.status);
    // keep the legacy boolean in sync: active=1 only for status='active'/'pending-usable'
    sets.push("active = ?");
    values.push(body.status === "active" ? 1 : 0);
  }

  if (body.full_name !== undefined && body.full_name.trim()) {
    sets.push("full_name = ?");
    values.push(body.full_name.trim());
  }
  if (body.email !== undefined) {
    sets.push("email = ?");
    values.push(body.email || null);
  }
  if (body.phone !== undefined) {
    sets.push("phone = ?");
    values.push(body.phone || null);
  }
  if (body.perm_profile !== undefined) {
    if (body.perm_profile && !PERM_PROFILES.includes(body.perm_profile as (typeof PERM_PROFILES)[number])) {
      return fail("bad_request", 400, "invalid_perm_profile");
    }
    if (body.perm_profile === "owner" && user.role !== "super_admin") return fail("owners_created_by_platform", 403);
    sets.push("perm_profile = ?");
    values.push(body.perm_profile || null);
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  sets.push("updated_at = datetime('now')");
  run(`UPDATE users SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);

  // Upgrade 0006 — the revocation kill-switch: status revoked (or any status
  // that blocks the account) tears down the live sessions and the encrypted
  // entitlement caches, so devices still online lock out immediately; a
  // device that comes back online is cut off by the next recheck probe.
  if (body.status === "revoked" || (typeof body.active === "boolean" && !body.active)) {
    run("DELETE FROM sessions WHERE user_id = ?", [id]);
    clearEntitlement(id);
  }

  auditLog(user.id, "update", "user", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}
