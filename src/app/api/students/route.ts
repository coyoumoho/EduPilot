import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const BASE_QUERY = `
  SELECT s.*, c.name class_name, gl.name level_name,
    (SELECT COUNT(*) FROM student_parent_links spl WHERE spl.student_id = s.id AND spl.school_id = s.school_id) parents_count
  FROM students s
  LEFT JOIN classes c ON c.id = s.class_id
  LEFT JOIN grade_levels gl ON gl.id = s.grade_level_id`;

/** GET /api/students?q=&class_id=&status=&page=&page_size=&format=csv */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const classId = Number(p.get("class_id")) || null;
  const status = p.get("status") ?? "";
  const format = p.get("format");

  const where: string[] = ["s.school_id = ?"];
  const params: unknown[] = [SID];
  if (q) {
    where.push("(s.first_name LIKE ? OR s.last_name LIKE ? OR s.student_no LIKE ? OR s.name_ar LIKE ? OR s.student_no LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `${q}%`);
  }
  if (classId) {
    where.push("s.class_id = ?");
    params.push(classId);
  }
  if (status && status !== "all") {
    where.push("s.status = ?");
    params.push(status);
  } else if (!status) {
    where.push("s.status = 'active'");
  }
  // teacher scope: only students in assigned classes
  if (user.role === "teacher" && user.teacher_id) {
    const classIds = all<{ class_id: number }>(
      "SELECT DISTINCT class_id FROM teacher_assignments WHERE teacher_id = ? AND academic_year_id = ? AND school_id = ?",
      [user.teacher_id, currentAcademicYearId(SID) ?? -1, SID]
    ).map((r) => r.class_id);
    where.push(classIds.length ? `s.class_id IN (${classIds.join(",")})` : "1=0");
  }

  const sql = `${BASE_QUERY} WHERE ${where.join(" AND ")} ORDER BY s.last_name, s.first_name`;

  if (format === "csv") {
    const rows = all<Record<string, unknown>>(sql, params);
    const header = ["student_no", "first_name", "last_name", "name_ar", "gender", "birth_date", "class_name", "level_name", "status", "enrollment_date"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((r) =>
        header.map((h) => `"${String(r[h as keyof typeof r] ?? "").replace(/"/g, '""')}"`).join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="students.csv"` },
    });
  }

  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(100, parseIntDef(p.get("page_size"), 20));
  const total = (get<{ n: number }>(`SELECT COUNT(*) n FROM students s LEFT JOIN classes c ON c.id = s.class_id WHERE ${where.join(" AND ")}`, params)?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  const meta = all<{ class_id: number; class_name: string; students: number }>(
    `SELECT c.id class_id, c.name class_name, COUNT(s.id) students
     FROM classes c LEFT JOIN students s ON s.class_id = c.id AND s.status='active' AND s.school_id = c.school_id
     WHERE c.academic_year_id = ? AND c.archived = 0 AND c.school_id = ? GROUP BY c.id ORDER BY c.name`,
    [currentAcademicYearId(SID) ?? -1, SID]
  );
  return ok({ rows, total, page, pages: Math.ceil(total / pageSize), classCounts: meta });
}

interface StudentInput {
  first_name: string;
  last_name: string;
  name_ar?: string;
  gender: "male" | "female";
  birth_date?: string;
  address?: string;
  enrollment_date: string;
  grade_level_id?: number;
  class_id?: number;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  blood_type?: string;
  medical_notes?: string;
  student_no?: string;
  clientUuid?: string;
  deviceId?: string;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as StudentInput;

  if (!body.first_name?.trim() || !body.last_name?.trim() || !body.gender || !body.enrollment_date) {
    return fail("bad_request", 400, "missing_fields");
  }
  const studentNo = body.student_no?.trim() || nextNumber("student", "S-");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }
  const exists = get("SELECT id FROM students WHERE student_no = ? AND school_id = ?", [studentNo, SID]);
  if (exists) return fail("duplicate", 409, "student_no_exists");

  // capacity check (class must belong to the acting school)
  if (body.class_id) {
    const cls = get<{ capacity: number; students: number }>(
      "SELECT capacity, (SELECT COUNT(*) FROM students s2 WHERE s2.class_id = classes.id AND s2.status='active' AND s2.school_id = classes.school_id) students FROM classes WHERE id = ? AND school_id = ?",
      [body.class_id, SID]
    );
    if (cls && cls.students >= cls.capacity) return fail("class_full", 409);
  }

  const id = tx(() => {
    run(
      `INSERT INTO students (student_no, first_name, last_name, name_ar, gender, birth_date, address, enrollment_date, grade_level_id, class_id, emergency_contact_name, emergency_contact_phone, blood_type, medical_notes, status, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?)`,
      [
        studentNo, body.first_name.trim(), body.last_name.trim(), body.name_ar ?? null, body.gender,
        body.birth_date ?? null, body.address ?? null, body.enrollment_date,
        body.grade_level_id ?? null, body.class_id ?? null,
        body.emergency_contact_name ?? null, body.emergency_contact_phone ?? null,
        body.blood_type ?? null, body.medical_notes ?? null, user.is_demo ? 1 : 0, SID,
      ]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "students", "create", "applied", id]);
  }
  auditLog(user.id, "create", "student", id, { student_no: studentNo });
  return ok({ id, student_no: studentNo }, 201);
}
