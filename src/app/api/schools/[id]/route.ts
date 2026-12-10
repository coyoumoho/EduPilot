import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { getLicense, licenseState, usage, usageEntries } from "@/lib/licenses";
import { getSubscription } from "@/lib/subscription";
import { validEmail, validPhone } from "@/lib/accounts";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/schools/[id] — school info + license + usage + users + history (platform.manage). */
export async function GET(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "platform.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const school = get<{ id: number; code: string; name_en: string; name_fr: string | null; name_ar: string | null; address: string | null; phone: string | null; email: string | null; status: string; created_at: string }>(
    "SELECT id, code, name_en, name_fr, name_ar, address, phone, email, status, created_at FROM schools WHERE id = ?",
    [Number(raw) || 0]
  );
  if (!school) return fail("not_found", 404, "school_not_found");

  const lic = getLicense(school.id);
  const u = usage(school.id);
  const users = all(
    `SELECT id, username, role, full_name, status, active, last_login_at, created_at FROM users
     WHERE school_id = ? ORDER BY role, username`,
    [school.id]
  );
  const history = all(
    `SELECT h.id, h.action, h.note, h.created_at, p1.name old_plan, p2.name new_plan, u.username actor
     FROM subscription_history h
     LEFT JOIN subscription_plans p1 ON p1.id = h.old_plan_id
     LEFT JOIN subscription_plans p2 ON p2.id = h.new_plan_id
     LEFT JOIN users u ON u.id = h.actor_id
     WHERE h.school_id = ? ORDER BY h.id DESC LIMIT 100`,
    [school.id]
  );

  return ok({
    school,
    subscription: getSubscription(school.id),
    license: lic ? { ...lic, state: licenseState(lic), usage: usageEntries(lic, u) } : null,
    usage: u,
    users,
    history,
  });
}

interface PatchInput {
  name_en?: string;
  name_fr?: string;
  name_ar?: string;
  address?: string;
  phone?: string;
  email?: string;
  status?: "active" | "suspended" | "archived";
  // Subscription management (upgrade 0005): the Super Admin's three levers.
  // activate → 'active' (sync + logins restored), deactivate → 'inactive'
  // (sync rejected, logins keep read access), suspend → 'suspended' (sync AND
  // logins refused — a full access block that also kills live sessions).
  subscription_status?: "active" | "inactive" | "suspended";
  // license management
  license?: {
    action: "assign_plan" | "activate" | "suspend" | "renew" | "extend" | "grace";
    plan_id?: number;
    expires_at?: string;
    grace_days?: number;
    trial?: boolean;
  };
}

/** PATCH /api/schools/[id] — edit school info and manage its license (platform.manage). */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "platform.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const id = Number(raw) || 0;
  const school = get<{ id: number }>("SELECT id FROM schools WHERE id = ?", [id]);
  if (!school) return fail("not_found", 404, "school_not_found");
  const body = (await req.json()) as PatchInput;

  if (body.email && !validEmail(body.email)) return fail("bad_request", 400, "invalid_email");
  if (body.phone && !validPhone(body.phone)) return fail("bad_request", 400, "invalid_phone");

  // school info
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const k of ["name_en", "name_fr", "name_ar", "address", "phone", "email"] as const) {
    const v = body[k];
    if (v !== undefined) { sets.push(`${k} = ?`); values.push(v || null); }
  }
  if (body.status && ["active", "suspended", "archived"].includes(body.status)) {
    sets.push("status = ?"); values.push(body.status);
  }
  if (body.subscription_status && ["active", "inactive", "suspended"].includes(body.subscription_status)) {
    sets.push("subscription_status = ?"); values.push(body.subscription_status);
  }
  if (sets.length) {
    sets.push("updated_at = datetime('now')");
    run(`UPDATE schools SET ${sets.join(", ")} WHERE id = ?`, [...values, id]);
    auditLog(user.id, "update", "school", id, { fields: sets.map((s) => s.split("=")[0]) });
    if (body.subscription_status) {
      const licId = get<{ id: number }>("SELECT id FROM school_licenses WHERE school_id = ? ORDER BY id DESC LIMIT 1", [id])?.id ?? null;
      run("INSERT INTO subscription_history (school_id, license_id, action, note, actor_id) VALUES (?,?,?,?,?)",
        [id, licId, `subscription_${body.subscription_status}`, "platform super admin", user.id]);
    }
  }

  // license management
  if (body.license) {
    const action = body.license.action;
    const lic = getLicense(id);
    if (!lic && action !== "assign_plan") return fail("not_found", 404, "license_not_found");

    switch (action) {
      case "assign_plan": {
        const plan = body.license.plan_id
          ? get<{ id: number; name: string }>("SELECT id, name FROM subscription_plans WHERE id = ?", [Number(body.license.plan_id)])
          : undefined;
        if (!plan) return fail("not_found", 404, "plan_not_found");
        const licenseNo = `LIC-${String(id).padStart(4, "0")}-${String(Date.now()).slice(-4)}`;
        const expires = body.license.expires_at ?? new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 19).replace("T", " ");
        run(
          `INSERT INTO school_licenses (school_id, plan_id, license_no, status, activated_at, expires_at, grace_days, last_validated_at, created_by)
           VALUES (?,?,?,?,datetime('now'),?,?,datetime('now'),?)`,
          [id, plan.id, licenseNo, body.license.trial ? "trial" : "active", expires, body.license.grace_days ?? 14, user.id]
        );
        const newLicId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
        run("INSERT INTO subscription_history (school_id, license_id, old_plan_id, new_plan_id, action, note, actor_id) VALUES (?,?,?,?,?,?,?)",
          [id, newLicId, lic?.plan_id ?? null, plan.id, "plan_assigned", plan.name, user.id]);
        auditLog(user.id, "assign_plan", "school", id, { plan_id: plan.id, plan_name: plan.name });
        break;
      }
      case "activate":
      case "renew": {
        const expires = body.license.expires_at ?? new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 19).replace("T", " ");
        run("UPDATE school_licenses SET status = 'active', activated_at = datetime('now'), expires_at = ?, last_validated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?",
          [expires, lic!.id]);
        run("INSERT INTO subscription_history (school_id, license_id, action, note, actor_id) VALUES (?,?,?, ?,?)",
          [id, lic!.id, action, body.license.expires_at ?? "renewed_1y", user.id]);
        auditLog(user.id, action === "renew" ? "renew_license" : "activate_license", "school", id, { expires_at: expires });
        break;
      }
      case "extend": {
        const base = lic!.expires_at ? Date.parse(lic!.expires_at.replace(" ", "T") + "Z") : Date.now();
        const days = body.license.grace_days ?? 30;
        const expires = new Date(Math.max(base, Date.now()) + days * 864e5).toISOString().slice(0, 19).replace("T", " ");
        run("UPDATE school_licenses SET expires_at = ?, updated_at = datetime('now') WHERE id = ?", [expires, lic!.id]);
        run("INSERT INTO subscription_history (school_id, license_id, action, note, actor_id) VALUES (?,?,?, ?,?)",
          [id, lic!.id, "extended", `+${days}d`, user.id]);
        auditLog(user.id, "extend_license", "school", id, { days });
        break;
      }
      case "grace": {
        const days = body.license.grace_days ?? 14;
        run("UPDATE school_licenses SET grace_days = ?, updated_at = datetime('now') WHERE id = ?", [days, lic!.id]);
        auditLog(user.id, "grace_license", "school", id, { grace_days: days });
        break;
      }
      case "suspend":
        run("UPDATE school_licenses SET status = 'suspended', updated_at = datetime('now') WHERE id = ?", [lic!.id]);
        run("INSERT INTO subscription_history (school_id, license_id, action, note, actor_id) VALUES (?,?,?,?,?)",
          [id, lic!.id, "suspended", null, user.id]);
        auditLog(user.id, "suspend_license", "school", id, {});
        break;
      default:
        return fail("bad_request", 400, "unknown_license_action");
    }
  }

  const lic = getLicense(id);
  return ok({
    id,
    subscription: getSubscription(id),
    license: lic ? { ...lic, state: licenseState(lic), usage: usageEntries(lic, usage(id)) } : null,
  });
}
