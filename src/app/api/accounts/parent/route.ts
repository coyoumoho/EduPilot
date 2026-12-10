import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run, tx, all } from "@/lib/db";
import {
  createAccount, assertLicense, uniqueUsername, validPhone, validEmail, logRelation, activationUrl, publicOrigin,
  type ActivationMethod,
} from "@/lib/accounts";
import { schoolIdOf } from "@/lib/licenses";

/**
 * POST /api/accounts/parent — DIRECT parent/guardian registration by the
 * School Administrator (Phase 3, core requirement). Creates the guardian
 * profile, the login account and validated student relationships in one
 * transaction; one parent can be linked to multiple children and multiple
 * guardians can be linked to one student.
 */

const RELATIONSHIPS = ["father", "mother", "guardian"] as const;

interface ParentAccountInput {
  first_name: string;
  last_name: string;
  name_ar?: string;
  relationship: string;
  phone?: string;
  phone_2?: string;
  email?: string;
  address?: string;
  occupation?: string;
  national_id?: string;
  username?: string;
  activation?: ActivationMethod;
  password?: string;
  student_ids?: number[];
  custody_note?: string;
  school_id?: number;
  clientUuid?: string;
  deviceId?: string;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.write");
  const denied2 = guard(user, "users.manage");
  if (denied || denied2) return (denied ?? denied2)!;

  const body = (await req.json()) as ParentAccountInput;
  if (!body.first_name?.trim() || !body.last_name?.trim()) return fail("bad_request", 400, "missing_fields");
  const relationship = body.relationship ?? "guardian";
  if (!RELATIONSHIPS.includes(relationship as (typeof RELATIONSHIPS)[number])) return fail("bad_request", 400, "invalid_relationship");
  if (!body.phone?.trim()) return fail("bad_request", 400, "missing_phone");
  if (!validPhone(body.phone) || !validPhone(body.phone_2)) return fail("bad_request", 400, "invalid_phone");
  if (!validEmail(body.email)) return fail("bad_request", 400, "invalid_email");
  if (body.password && body.password.length < 6) return fail("weak_password", 400, "password_too_short");

  const schoolId = user.role === "super_admin" && body.school_id ? Number(body.school_id) : schoolIdOf(user);

  // Phase 7 — license enforcement before creating a parent account
  try {
    assertLicense(schoolId, "parents");
  } catch (err) {
    const e = err as { denial?: { code: string; message: string; usage: unknown } };
    if (e.denial) return NextResponse.json({ ok: false, ...e.denial }, { status: 403 });
    throw err;
  }

  // idempotency (offline replay safety)
  if (body.clientUuid) {
    const dup = get<{ result_ref_id: number }>("SELECT result_ref_id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true, user_id: dup.result_ref_id });
  }

  // validate student links server-side (same school only)
  const wantedIds = Array.from(new Set((body.student_ids ?? []).map(Number).filter(Number.isFinite)));
  const students = wantedIds.map((sid) =>
    get<{ id: number; student_no: string; first_name: string; last_name: string }>(
      "SELECT id, student_no, first_name, last_name FROM students WHERE id = ? AND school_id = ? AND status != 'archived'",
      [sid, schoolId]
    )
  );
  const missing = wantedIds.filter((sid, i) => !students[i]);
  if (missing.length) return fail("students_not_found", 400, "invalid_student_link");

  const fullName = `${body.first_name.trim()} ${body.last_name.trim()}`;
  const base = (body.username?.trim() || `${body.first_name.trim().toLowerCase()}.${body.last_name.trim().toLowerCase()}`).replace(/[^a-zA-Z0-9._-]/g, "");
  if (!base) return fail("bad_request", 400, "invalid_username");
  const username = uniqueUsername(base);
  const activation: ActivationMethod = body.activation ?? "temp_password";

  const result = tx(() => {
    const code = nextNumber("parent", "P-");
    run(
      `INSERT INTO parents (code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address,
        occupation, national_id, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        code, body.first_name.trim(), body.last_name.trim(), body.name_ar ?? null, relationship,
        body.phone ?? null, body.phone_2 ?? null, body.email ?? null, body.address ?? null,
        body.occupation ?? null, body.national_id ?? null, user.is_demo ? 1 : 0, schoolId,
      ]
    );
    const parentId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);

    const account = createAccount({
      username,
      role: "parent",
      fullName,
      email: body.email ?? null,
      phone: body.phone ?? null,
      parentId,
      activation,
      password: body.password,
      schoolId,
      createdBy: user.id,
      isDemo: user.is_demo ? 1 : 0,
    });

    // link the guardian to each student (server-validated, history recorded)
    for (const s of students) {
      if (!s) continue;
      const existing = get<{ count: number }>(
        "SELECT COUNT(*) count FROM student_parent_links WHERE student_id = ?", [s.id]
      );
      const isPrimary = (existing?.count ?? 0) === 0 ? 1 : 0;
      run(
        "INSERT OR IGNORE INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo, school_id) VALUES (?,?,?,?,?,?)",
        [s.id, parentId, isPrimary, 1, user.is_demo ? 1 : 0, schoolId]
      );
      logRelation(s.id, parentId, "link", user.id, {
        custody_note: body.custody_note ?? null,
        relationship,
        via: "direct_registration",
      });
    }

    auditLog(user.id, "create", "parent", parentId, { code, account: username, activation, children: students.length });
    return { parentId, account, children: students.map((s) => ({ id: s!.id, student_no: s!.student_no })) };
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "accounts_parent", "create", "applied", result.account.userId]);
  }

  return ok({
    parent_id: result.parentId,
    user_id: result.account.userId,
    username,
    activation: result.account.activation,
    children: result.children,
    origin: publicOrigin(req.headers),
  }, 201);
}

/** GET /api/accounts/parent — helper listing parent accounts (users.manage). */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const schoolId = Number(req.nextUrl.searchParams.get("school_id")) || schoolIdOf(user);
  const rows = all(
    `SELECT u.id, u.username, u.full_name, u.status, u.last_login_at, u.active,
       p.code, p.relationship, p.id parent_id,
       (SELECT COUNT(*) FROM student_parent_links l WHERE l.parent_id = p.id) children_count
     FROM users u JOIN parents p ON p.id = u.parent_id
     WHERE u.role = 'parent' AND u.school_id = ? ORDER BY p.last_name, p.first_name`,
    [schoolId]
  );
  return ok({ rows, total: rows.length });
}
