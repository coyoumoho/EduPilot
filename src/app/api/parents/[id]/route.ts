import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, hashPassword } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

/** GET /api/parents/[id] — full profile + children + linked user account. Perm parents.read. */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);

  const parent = get(
    `SELECT p.* FROM parents p WHERE p.id = ?`,
    [id]
  );
  // tenant scope: a foreign-school parent is indistinguishable from a missing one
  if (!parent || (parent as { school_id: number }).school_id !== SID) return fail("not_found", 404);

  const children = all(
    `SELECT s.id student_id, s.student_no, s.first_name, s.last_name, s.name_ar, s.status,
       c.name class_name, spl.is_primary, spl.financial_responsibility
     FROM student_parent_links spl
     JOIN students s ON s.id = spl.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE spl.parent_id = ? AND spl.school_id = ?
     ORDER BY spl.is_primary DESC, s.first_name`,
    [id, SID]
  );
  const account = get(
    `SELECT id, username, role, active, must_change_password, last_login_at
     FROM users WHERE parent_id = ? AND school_id = ? LIMIT 1`,
    [id, SID]
  );
  return ok({ parent, children, account: account ?? null });
}

interface ParentPatch {
  baseUpdatedAt?: string;
  clientUuid?: string;
  first_name?: string;
  last_name?: string;
  name_ar?: string;
  relationship?: "father" | "mother" | "guardian";
  phone?: string;
  phone_2?: string;
  email?: string;
  address?: string;
  occupation?: string;
  national_id?: string;
  action?: "link_student" | "unlink_student" | "create_account";
  student_id?: number;
  is_primary?: boolean;
  financial_responsibility?: boolean;
  username?: string;
  password?: string;
}

/** PATCH /api/parents/[id] — field updates + link/unlink child + create account. Perm parents.write. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const body = (await req.json()) as ParentPatch;
  const current = get<{ updated_at: string; school_id: number }>("SELECT updated_at, school_id FROM parents WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // ---------------- actions (no field update) ----------------
  if (body.action === "link_student") {
    const studentId = Number(body.student_id);
    if (!studentId) return fail("bad_request", 400, "missing_student");
    const student = get<{ id: number }>("SELECT id FROM students WHERE id = ? AND school_id = ?", [studentId, SID]);
    if (!student) return fail("not_found", 404, "student_not_found");
    const existing = get<{ id: number }>("SELECT id FROM student_parent_links WHERE student_id = ? AND parent_id = ? AND school_id = ?", [studentId, id, SID]);
    if (existing) return fail("duplicate", 409, "link_exists");
    run(
      "INSERT INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo, school_id) VALUES (?,?,?,?,?,?)",
      [studentId, id, body.is_primary === false ? 0 : 1, body.financial_responsibility === false ? 0 : 1, user.is_demo ? 1 : 0, SID]
    );
    auditLog(user.id, "link", "parent", id, { student_id: studentId });
    return ok({ id });
  }

  if (body.action === "unlink_student") {
    const studentId = Number(body.student_id);
    if (!studentId) return fail("bad_request", 400, "missing_student");
    const res = run("DELETE FROM student_parent_links WHERE student_id = ? AND parent_id = ? AND school_id = ?", [studentId, id, SID]);
    if (!res.changes) return fail("not_found", 404, "link_not_found");
    auditLog(user.id, "unlink", "parent", id, { student_id: studentId });
    return ok({ id });
  }

  if (body.action === "create_account") {
    const username = (body.username ?? "").trim();
    const password = body.password ?? "";
    if (!username) return fail("bad_request", 400, "missing_username");
    if (password.length < 6) return fail("weak_password", 400, "password_too_short");
    if (get("SELECT id FROM users WHERE username = ?", [username])) return fail("users.usernameExists", 409);
    const existingAccount = get<{ id: number }>("SELECT id FROM users WHERE parent_id = ?", [id]);
    if (existingAccount) return fail("duplicate", 409, "account_exists");
    const parent = get<{ first_name: string; last_name: string; email: string | null }>(
      "SELECT first_name, last_name, email FROM parents WHERE id = ?", [id]
    );
    run(
      `INSERT INTO users (username, password_hash, role, full_name, email, active, parent_id, must_change_password, is_demo, school_id)
       VALUES (?,?,?,?,?,1,?,1,?,?)`,
      [username, hashPassword(password), "parent", `${parent?.first_name ?? ""} ${parent?.last_name ?? ""}`.trim(), parent?.email ?? null, id, user.is_demo ? 1 : 0, SID]
    );
    const accountId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    auditLog(user.id, "create", "user", accountId, { username, role: "parent", parent_id: id });
    return ok({ id, account_id: accountId }, 201);
  }

  if (body.action) return fail("bad_request", 400, "unknown_action");

  // ---------------- plain field update ----------------
  const fields = ["first_name", "last_name", "name_ar", "relationship", "phone", "phone_2", "email", "address", "occupation", "national_id"];
  const rec = body as unknown as Record<string, unknown>;
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const f of fields) {
    if (f in rec && rec[f] !== undefined) {
      if (f === "relationship" && !["father", "mother", "guardian"].includes(String(rec[f]))) {
        return fail("bad_request", 400, "invalid_relationship");
      }
      sets.push(`${f} = ?`);
      values.push(typeof rec[f] === "string" ? String(rec[f]).trim() : rec[f]);
    }
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE parents SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  auditLog(user.id, "update", "parent", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** DELETE /api/parents/[id] — soft archive. Perm parents.write. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const id = await idFrom(ctx);
  const current = get<{ code: string; school_id: number }>("SELECT code, school_id FROM parents WHERE id = ?", [id]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  run("UPDATE parents SET archived = 1 WHERE id = ? AND school_id = ?", [id, SID]);
  auditLog(user.id, "archive", "parent", id, { code: current.code });
  return ok({ id, archived: true });
}
