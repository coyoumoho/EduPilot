import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const BASE_QUERY = (yearId: number, sid: number) => `
  SELECT t.id, t.employee_no, t.first_name, t.last_name, t.name_ar, t.gender, t.email, t.phone,
    t.address, t.specialization, t.hire_date, t.base_salary, t.archived, t.updated_at,
    (SELECT COUNT(DISTINCT ta.subject_id) FROM teacher_assignments ta WHERE ta.teacher_id = t.id AND ta.academic_year_id = ${yearId} AND ta.school_id = ${sid}) subjects_count,
    (SELECT COUNT(DISTINCT ta.class_id) FROM teacher_assignments ta WHERE ta.teacher_id = t.id AND ta.academic_year_id = ${yearId} AND ta.school_id = ${sid}) classes_count,
    (SELECT ROUND(COALESCE(SUM((julianday(ts.end_time) - julianday(ts.start_time)) * 24), 0), 2)
       FROM timetable_sessions ts WHERE ts.teacher_id = t.id AND ts.academic_year_id = ${yearId} AND ts.school_id = ${sid}) weekly_hours
  FROM teachers t`;

/** GET /api/teachers?q=&subject_id=&page=&page_size=&format=csv — perm teachers.read */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const subjectId = Number(p.get("subject_id")) || null;
  const format = p.get("format");
  const yearId = Math.max(0, currentAcademicYearId(SID) ?? 0);

  const where: string[] = ["t.archived = 0", "t.school_id = ?"];
  const params: unknown[] = [SID];
  if (q) {
    where.push("(t.first_name LIKE ? OR t.last_name LIKE ? OR t.name_ar LIKE ? OR t.employee_no LIKE ? OR t.email LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (subjectId) {
    where.push("t.id IN (SELECT ta.teacher_id FROM teacher_assignments ta WHERE ta.subject_id = ? AND ta.school_id = ?)");
    params.push(subjectId, SID);
  }

  const sql = `${BASE_QUERY(yearId, SID)} WHERE ${where.join(" AND ")} ORDER BY t.last_name, t.first_name`;

  if (format === "csv") {
    const rows = all<Record<string, unknown>>(sql, params);
    const header = ["employee_no", "first_name", "last_name", "name_ar", "gender", "email", "phone", "specialization", "hire_date", "base_salary", "subjects_count", "classes_count", "weekly_hours"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((r) =>
        header.map((h) => `"${String(r[h as keyof typeof r] ?? "").replace(/"/g, '""')}"`).join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="teachers.csv"` },
    });
  }

  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(100, parseIntDef(p.get("page_size"), 20));
  const total = (get<{ n: number }>(`SELECT COUNT(*) n FROM teachers t WHERE ${where.join(" AND ")}`, params)?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return ok({ rows, total, page, pages: Math.max(1, Math.ceil(total / pageSize)) });
}

interface TeacherInput {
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
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/teachers — create (employee_no auto). Perm teachers.write; idempotent via clientUuid. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "teachers.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as TeacherInput;

  if (!body.first_name?.trim() || !body.last_name?.trim()) {
    return fail("bad_request", 400, "missing_fields");
  }
  if (body.gender && !["male", "female"].includes(body.gender)) return fail("bad_request", 400, "invalid_gender");
  if (body.base_salary !== undefined && body.base_salary !== null && Number(body.base_salary) < 0) {
    return fail("bad_request", 400, "invalid_salary");
  }
  const employeeNo = nextNumber("employee", "T-");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const id = tx(() => {
    run(
      `INSERT INTO teachers (employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization, hire_date, base_salary, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        employeeNo, body.first_name.trim(), body.last_name.trim(), body.name_ar ?? null,
        body.gender ?? null, body.email ?? null, body.phone ?? null, body.address ?? null,
        body.specialization ?? null, body.hire_date ?? null,
        body.base_salary !== undefined && body.base_salary !== null ? Number(body.base_salary) : null,
        user.is_demo ? 1 : 0, SID,
      ]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "teachers", "create", "applied", id]);
  }
  auditLog(user.id, "create", "teacher", id, { employee_no: employeeNo });
  return ok({ id, employee_no: employeeNo }, 201);
}
