import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { licenseState, usage, usageEntries, type LicenseState } from "@/lib/licenses";
import { getSubscription, type EffectiveSubscription } from "@/lib/subscription";
import { createAccount, validEmail, validPhone } from "@/lib/accounts";

/**
 * Platform Owner school management (Phase 8 + upgrade 0005 subscriptions).
 * Everything here requires the `platform.manage` permission which ONLY the
 * Platform Super Admin (super_admin) holds — school administrators are
 * rejected with 403. Each school carries a subscription lever
 * (active/inactive/suspended) plus the 500 MAD setup / 600 MAD annual pricing
 * snapshot from its plan.
 */

/** GET /api/schools — every school with subscription state, license, usage and user counts. */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "platform.manage");
  if (denied) return denied;

  const schools = all<{ id: number; code: string; name_en: string; name_fr: string | null; name_ar: string | null; address: string | null; phone: string | null; email: string | null; status: string; subscription_status: string; created_at: string }>(
    "SELECT id, code, name_en, name_fr, name_ar, address, phone, email, status, subscription_status, created_at FROM schools WHERE status != 'archived' ORDER BY id"
  );

  const rows = schools.map((s) => {
    const lic = get<{ plan_code: string; plan_name: string; status: string; expires_at: string | null; grace_days: number; license_no: string; max_admins: number; max_teachers: number; max_parents: number; max_students: number; setup_fee: number; annual_fee: number }>(
      `SELECT p.code plan_code, p.name plan_name, p.max_admins, p.max_teachers, p.max_parents, p.max_students,
              l.status, l.expires_at, l.grace_days, l.license_no, l.setup_fee, l.annual_fee
       FROM school_licenses l JOIN subscription_plans p ON p.id = l.plan_id
       WHERE l.school_id = ? ORDER BY l.id DESC LIMIT 1`,
      [s.id]
    );
    const state: LicenseState = lic ? licenseState(lic) : "expired";
    const u = usage(s.id);
    const sub = getSubscription(s.id);
    const effective: EffectiveSubscription = sub?.effective ?? "inactive";
    return {
      ...s,
      license_no: lic?.license_no ?? null,
      plan_code: lic?.plan_code ?? null,
      plan_name: lic?.plan_name ?? null,
      license_status: lic?.status ?? null,
      license_state: state,
      subscription_status: s.subscription_status,
      effective_subscription: effective,
      setup_fee: lic?.setup_fee ?? 500,
      annual_fee: lic?.annual_fee ?? 600,
      expires_at: lic?.expires_at ?? null,
      grace_days: lic?.grace_days ?? 0,
      usage: lic ? usageEntries(lic as never, u) : [],
      teachers: u.teachers, parents: u.parents, students: u.students, admins: u.admins,
    };
  });

  return ok({
    rows,
    total: rows.length,
    totals: {
      schools: rows.length,
      active_subscriptions: rows.filter((r) => r.effective_subscription === "active" || r.effective_subscription === "trial").length,
      suspended_subscriptions: rows.filter((r) => r.effective_subscription === "suspended").length,
      active_licenses: rows.filter((r) => r.license_state === "active" || r.license_state === "trial").length,
      expiring_soon: rows.filter((r) => r.expires_at && Date.parse(r.expires_at.replace(" ", "T") + "Z") - Date.now() < 30 * 864e5 && r.license_state === "active").length,
      teachers: rows.reduce((a, r) => a + r.teachers, 0),
      parents: rows.reduce((a, r) => a + r.parents, 0),
      students: rows.reduce((a, r) => a + r.students, 0),
    },
  });
}

interface CreateSchoolInput {
  name_en: string;
  name_fr?: string;
  name_ar?: string;
  address?: string;
  phone?: string;
  email?: string;
  plan_code?: string;      // default PROFESSIONAL
  trial?: boolean;
  expires_at?: string;    // ISO date
  grace_days?: number;
  // first school administrator (bootstraps the school workspace)
  admin_username?: string;
  admin_full_name?: string;
  admin_password?: string;
  admin_email?: string;
  admin_phone?: string;
}

/** POST /api/schools — create a school, its license and optionally its first admin. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "platform.manage");
  if (denied) return denied;

  const body = (await req.json()) as CreateSchoolInput;
  if (!body.name_en?.trim()) return fail("bad_request", 400, "missing_name");
  if (body.email && !validEmail(body.email)) return fail("bad_request", 400, "invalid_email");
  if (body.phone && !validPhone(body.phone)) return fail("bad_request", 400, "invalid_phone");

  const plan = get<{ id: number; code: string }>(
    "SELECT id, code FROM subscription_plans WHERE code = ? AND active = 1",
    [body.plan_code ?? "PROFESSIONAL"]
  );
  if (!plan) return fail("not_found", 404, "plan_not_found");

  const created = (() => {
    try {
      return tx(() => {
        const code = nextSchoolCode();
    run(
      "INSERT INTO schools (code, name_en, name_fr, name_ar, address, phone, email, status) VALUES (?,?,?,?,?,?,?,'active')",
      [code, body.name_en.trim(), body.name_fr ?? null, body.name_ar ?? null, body.address ?? null, body.phone ?? null, body.email ?? null]
    );
    const schoolId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);

    const licenseNo = `LIC-${code.replace("SCH-", "")}-${String(Date.now()).slice(-4)}`;
    const expires = body.expires_at ?? new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 19).replace("T", " ");
    const planFees = get<{ setup_fee: number; annual_fee: number }>(
      "SELECT setup_fee, annual_fee FROM subscription_plans WHERE id = ?",
      [plan.id]
    );
    const setupFee = planFees?.setup_fee ?? 500;
    const annualFee = planFees?.annual_fee ?? 600;
    run(
      `INSERT INTO school_licenses (school_id, plan_id, license_no, status, activated_at, expires_at, grace_days, last_validated_at, created_by, setup_fee, annual_fee)
       VALUES (?,?,?,?,datetime('now'),?,?,datetime('now'),?,?,?)`,
      [schoolId, plan.id, licenseNo, body.trial ? "trial" : "active", expires, body.grace_days ?? 14, user.id, setupFee, annualFee]
    );
    const licenseId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    run("INSERT INTO subscription_history (school_id, license_id, new_plan_id, action, note, actor_id) VALUES (?,?,?,?,?,?)",
      [schoolId, licenseId, plan.id, "license_created", `setup ${setupFee} MAD + ${annualFee} MAD/year${body.trial ? " (trial)" : ""}`, user.id]);

    let admin: { username: string; user_id: number } | null = null;
    if (body.admin_username?.trim() && body.admin_full_name?.trim()) {
      if (get("SELECT id FROM users WHERE username = ?", [body.admin_username.trim()])) {
        throw Object.assign(new Error("duplicate"), { code: "users.usernameExists" });
      }
      const account = createAccount({
        username: body.admin_username.trim(),
        role: "admin",
        fullName: body.admin_full_name.trim(),
        email: body.admin_email ?? null,
        phone: body.admin_phone ?? null,
        activation: "temp_password",
        password: body.admin_password && body.admin_password.length >= 6 ? body.admin_password : undefined,
        schoolId,
        createdBy: user.id,
        permProfile: "owner", // the first administrator of a school is its School Owner
      });
      admin = { username: body.admin_username.trim(), user_id: account.userId };
    }

    auditLog(user.id, "create", "school", schoolId, { code, plan: plan.code, trial: !!body.trial, admin: admin?.username ?? null });
        return { schoolId, code, licenseNo, admin };
      });
    } catch (err) {
      const e = err as { code?: string };
      if (e.code === "users.usernameExists") return { error: "admin_username_exists" as const };
      throw err;
    }
  })();

  if ("error" in created) return fail("users.usernameExists", 409, created.error);

  return ok(created, 201);
}

function nextSchoolCode(): string {
  const row = get<{ n: number }>("SELECT COUNT(*) n FROM schools");
  let n = (row?.n ?? 0) + 1;
  let code = `SCH-${String(n).padStart(4, "0")}`;
  while (get("SELECT id FROM schools WHERE code = ?", [code])) {
    n += 1;
    code = `SCH-${String(n).padStart(4, "0")}`;
  }
  return code;
}
