import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, canManageAdmins, PERM_PROFILES } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";
import { assertLicense } from "@/lib/accounts";

const ROLES = ["super_admin", "admin", "teacher", "parent"] as const;
type Role = (typeof ROLES)[number];

/**
 * GET /api/users?role=&status=&school_id=&format=csv — list users with linked
 * entity names. Perm users.manage. Never exposes password_hash. School-scoped:
 * users can only see the accounts of their own school (the Platform Owner may
 * query any school).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;

  const p = req.nextUrl.searchParams;
  const role = p.get("role") ?? "";
  const status = p.get("status") ?? "";
  const q = (p.get("q") ?? "").trim();
  const format = p.get("format");
  const schoolId = user.role === "super_admin" && p.get("school_id") ? Number(p.get("school_id")) : schoolIdOf(user);

  const where: string[] = ["u.school_id = ?"];
  const params: unknown[] = [schoolId];
  if (role && ROLES.includes(role as Role)) {
    where.push("u.role = ?");
    params.push(role);
  }
  if (status && ["active", "suspended", "inactive", "pending"].includes(status)) {
    where.push("u.status = ?");
    params.push(status);
  }
  if (q) {
    where.push("(u.username LIKE ? OR u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  const rows = all(
    `SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.active, u.teacher_id, u.parent_id,
       u.must_change_password, u.last_login_at, u.is_demo, u.created_at, u.updated_at,
       u.school_id, u.status, u.perm_profile, u.created_by,
       CASE WHEN u.teacher_id IS NOT NULL THEN tr.first_name || ' ' || tr.last_name END teacher_name,
       CASE WHEN u.parent_id IS NOT NULL THEN pr.first_name || ' ' || pr.last_name END parent_name,
       (SELECT COUNT(*) FROM student_parent_links l WHERE l.parent_id = u.parent_id) children_count,
       sc.name_en school_name
     FROM users u
     LEFT JOIN teachers tr ON tr.id = u.teacher_id
     LEFT JOIN parents pr ON pr.id = u.parent_id
     LEFT JOIN schools sc ON sc.id = u.school_id
     WHERE ${where.join(" AND ")}
     ORDER BY u.username`,
    params
  );

  if (format === "csv") {
    const header = ["username", "role", "full_name", "email", "phone", "status", "last_login_at", "school_name"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((r) =>
        header.map((h) => `"${String((r as Record<string, unknown>)[h] ?? "").toString().replace(/"/g, '""')}"`).join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="users.csv"` },
    });
  }

  return ok({ rows, total: rows.length, school_id: schoolId });
}

interface UserInput {
  username: string;
  password: string;
  role: Role;
  full_name: string;
  email?: string;
  phone?: string;
  teacher_id?: number;
  parent_id?: number;
  perm_profile?: string | null;
  school_id?: number;
  status?: string;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/users — create account. Perm users.manage; username unique; password >= 6. School-scoped. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const body = (await req.json()) as UserInput;

  const username = (body.username ?? "").trim();
  if (!username || !body.password || !body.role || !body.full_name?.trim()) {
    return fail("bad_request", 400, "missing_fields");
  }
  if (!ROLES.includes(body.role)) return fail("bad_request", 400, "invalid_role");
  if (body.password.length < 6) return fail("weak_password", 400, "password_too_short");
  if (get("SELECT id FROM users WHERE username = ?", [username])) return fail("users.usernameExists", 409);
  if (body.perm_profile && !PERM_PROFILES.includes(body.perm_profile as (typeof PERM_PROFILES)[number])) {
    return fail("bad_request", 400, "invalid_perm_profile");
  }

  // privilege escalation firewall (Phase 3): only the Platform Owner or a
  // School Owner may create administrator accounts; nobody but the Platform
  // Owner creates Platform Owners. An ordinary administrator can therefore
  // never mint an account with higher powers than its own.
  if ((body.role === "admin" || body.role === "super_admin") && !canManageAdmins(user)) {
    return fail("admins_managed_by_owner", 403);
  }
  if (body.role === "admin" && body.perm_profile === "owner" && user.role !== "super_admin") {
    return fail("owners_created_by_platform", 403);
  }

  const schoolId = user.role === "super_admin" && body.school_id ? Number(body.school_id) : schoolIdOf(user);

  // Phase 7 — license enforcement before creating an administrator account
  if (body.role === "admin" || body.role === "super_admin") {
    try {
      assertLicense(schoolId, "admins");
    } catch (err) {
      const e = err as { denial?: { code: string; message: string; usage: unknown } };
      if (e.denial) return NextResponse.json({ ok: false, ...e.denial }, { status: 403 });
      throw err;
    }
  }

  // optional profile links (validated for existence and same school)
  let teacherId: number | null = null;
  let parentId: number | null = null;
  if (body.role === "teacher" && body.teacher_id) {
    if (!get("SELECT id FROM teachers WHERE id = ? AND school_id = ?", [Number(body.teacher_id), schoolId])) return fail("not_found", 404, "teacher_not_found");
    teacherId = Number(body.teacher_id);
  }
  if (body.role === "parent" && body.parent_id) {
    if (!get("SELECT id FROM parents WHERE id = ? AND school_id = ?", [Number(body.parent_id), schoolId])) return fail("not_found", 404, "parent_not_found");
    parentId = Number(body.parent_id);
  }

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const status = body.status === "pending" ? "pending" : "active";
  const { hashPassword } = await import("@/lib/auth");
  run(
    `INSERT INTO users (username, password_hash, role, full_name, email, phone, active, teacher_id, parent_id,
      must_change_password, is_demo, school_id, status, perm_profile, created_by)
     VALUES (?,?,?,?,?,?,1,?,?,1,?,?,?,?,?)`,
    [
      username, hashPassword(body.password), body.role, body.full_name.trim(),
      body.email ?? null, body.phone ?? null, teacherId, parentId,
      user.is_demo ? 1 : 0, schoolId, status, body.perm_profile ?? null, user.id,
    ]
  );
  const id = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "users", "create", "applied", id]);
  }
  auditLog(user.id, "create", "user", id, { username, role: body.role, school_id: schoolId });
  return ok({ id, username }, 201);
}
