import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run, tx, all } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import {
  createAccount, assertLicense, uniqueUsername, validPhone, validEmail, activationUrl, publicOrigin,
  type ActivationMethod,
} from "@/lib/accounts";
import { schoolIdOf } from "@/lib/licenses";

/**
 * POST /api/accounts/teacher — DIRECT teacher registration by the School
 * Administrator (Phase 2, core requirement). Creates the teacher profile,
 * the login account, subject/class assignments and the chosen activation
 * method in one transaction. No invitation round-trip is required.
 */

interface TeacherAccountInput {
  first_name: string;
  last_name: string;
  name_ar?: string;
  gender?: "male" | "female";
  email?: string;
  phone?: string;
  address?: string;
  specialization?: string;
  hire_date?: string;
  base_salary?: number;
  username?: string;
  activation?: ActivationMethod;
  password?: string;
  subject_ids?: number[];
  class_ids?: number[];
  schedule_note?: string;
  school_id?: number;
  clientUuid?: string;
  deviceId?: string;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.write");
  const denied2 = guard(user, "users.manage");
  if (denied || denied2) return (denied ?? denied2)!;

  const body = (await req.json()) as TeacherAccountInput;
  if (!body.first_name?.trim() || !body.last_name?.trim()) return fail("bad_request", 400, "missing_fields");
  if (!validPhone(body.phone)) return fail("bad_request", 400, "invalid_phone");
  if (!validEmail(body.email)) return fail("bad_request", 400, "invalid_email");
  if (body.gender && !["male", "female"].includes(body.gender)) return fail("bad_request", 400, "invalid_gender");
  if (body.password && body.password.length < 6) return fail("weak_password", 400, "password_too_short");

  const schoolId = user.role === "super_admin" && body.school_id ? Number(body.school_id) : schoolIdOf(user);

  // Phase 7 — license enforcement before creating a teacher
  try {
    assertLicense(schoolId, "teachers");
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

  const fullName = `${body.first_name.trim()} ${body.last_name.trim()}`;
  const base = (body.username?.trim() || `${body.first_name.trim().toLowerCase()}.${body.last_name.trim().toLowerCase()}`).replace(/[^a-zA-Z0-9._-]/g, "");
  if (!base) return fail("bad_request", 400, "invalid_username");
  const username = uniqueUsername(base);
  const activation: ActivationMethod = body.activation ?? "temp_password";

  const result = tx(() => {
    const employeeNo = nextNumber("employee", "T-");

    run(
      `INSERT INTO teachers (employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization,
        hire_date, base_salary, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        employeeNo, body.first_name.trim(), body.last_name.trim(), body.name_ar ?? null,
        body.gender ?? null, body.email ?? null, body.phone ?? null, body.address ?? null,
        body.specialization ?? null, body.hire_date ?? null,
        body.base_salary !== undefined && body.base_salary !== null ? Number(body.base_salary) : null,
        user.is_demo ? 1 : 0, schoolId,
      ]
    );
    const teacherId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);

    const account = createAccount({
      username,
      role: "teacher",
      fullName,
      email: body.email ?? null,
      phone: body.phone ?? null,
      teacherId,
      activation,
      password: body.password,
      schoolId,
      createdBy: user.id,
      isDemo: user.is_demo ? 1 : 0,
    });

    // subject / class assignments for the current academic year
    const yearId = currentAcademicYearId();
    if (yearId) {
      const subjectIds = (body.subject_ids ?? []).map(Number).filter((n) => Number.isFinite(n));
      const classIds = (body.class_ids ?? []).map(Number).filter((n) => Number.isFinite(n));
      const validSubjects = subjectIds.filter((sid) => get("SELECT id FROM subjects WHERE id = ?", [sid]));
      const validClasses = classIds.filter((cid) => get("SELECT id FROM classes WHERE id = ?", [cid]));
      for (const cid of validClasses) {
        for (const sid of validSubjects) {
          run(
            "INSERT OR IGNORE INTO teacher_assignments (teacher_id, class_id, subject_id, academic_year_id, is_demo) VALUES (?,?,?,?,?)",
            [teacherId, cid, sid, yearId, user.is_demo ? 1 : 0]
          );
        }
      }
    }

    auditLog(user.id, "create", "teacher", teacherId, { employee_no: employeeNo, account: username, activation });
    return { teacherId, account };
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "accounts_teacher", "create", "applied", result.account.userId]);
  }

  const origin = publicOrigin(req.headers);
  return ok({
    teacher_id: result.teacherId,
    user_id: result.account.userId,
    username,
    activation: {
      ...result.account.activation,
      url: result.account.activation.token ? activationUrl(result.account.activation.token, origin) : undefined,
    },
    origin,
  }, 201);
}

/** GET /api/accounts/teacher — helper listing teacher accounts (users.manage). */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const schoolId = Number(req.nextUrl.searchParams.get("school_id")) || schoolIdOf(user);
  const rows = all(
    `SELECT u.id, u.username, u.full_name, u.status, u.last_login_at, u.active,
       t.employee_no, t.specialization, t.id teacher_id
     FROM users u JOIN teachers t ON t.id = u.teacher_id
     WHERE u.role = 'teacher' AND u.school_id = ? ORDER BY t.last_name, t.first_name`,
    [schoolId]
  );
  return ok({ rows, total: rows.length });
}
