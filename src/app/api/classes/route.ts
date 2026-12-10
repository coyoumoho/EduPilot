import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, teacherClassIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/** GET /api/classes?academic_year_id=&q=&archived=1
 *  Classes with level name, room, homeroom teacher name and student count.
 *  Read: admins (academics.manage) and teachers scoped to their assigned classes. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "admin" && user.role !== "super_admin" && user.role !== "teacher") {
    return fail("forbidden", 403);
  }

  const p = req.nextUrl.searchParams;
  const SID = schoolIdOf(user);
  const q = (p.get("q") ?? "").trim();
  const yearId = Number(p.get("academic_year_id")) || currentAcademicYearId(SID) || -1;
  const archived = p.get("archived") === "1" || p.get("archived") === "all";

  const where: string[] = ["c.school_id = ?", "c.academic_year_id = ?"];
  const params: unknown[] = [SID, yearId];
  if (!archived) where.push("c.archived = 0");
  if (q) {
    where.push("(c.name LIKE ? OR c.room LIKE ? OR t.first_name LIKE ? OR t.last_name LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (user.role === "teacher") {
    const ids = teacherClassIds(user, yearId);
    where.push(ids.length && !ids.includes(-1) ? `c.id IN (${ids.join(",")})` : "1=0");
  }

  const rows = all<Record<string, unknown>>(
    `SELECT c.id, c.name, c.room, c.capacity, c.archived, c.homeroom_teacher_id, c.grade_level_id, c.academic_year_id,
       gl.name level_name, ay.name year_name,
       t.first_name || ' ' || t.last_name homeroom_name,
       (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active') students
     FROM classes c
     JOIN grade_levels gl ON gl.id = c.grade_level_id
     JOIN academic_years ay ON ay.id = c.academic_year_id
     LEFT JOIN teachers t ON t.id = c.homeroom_teacher_id
     WHERE ${where.join(" AND ")}
     ORDER BY gl.level_order, c.name`,
    params
  );
  return ok({ rows });
}

interface ClassInput {
  name?: string;
  grade_level_id?: number;
  academic_year_id?: number;
  room?: string;
  capacity?: number;
  homeroom_teacher_id?: number;
  clientUuid?: string;
  deviceId?: string;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const body = (await req.json()) as ClassInput;
  const SID = schoolIdOf(user);

  const name = String(body.name ?? "").trim();
  const levelId = Number(body.grade_level_id) || 0;
  const yearId = Number(body.academic_year_id) || 0;
  if (!name || !levelId || !yearId) return fail("bad_request", 400, "missing_fields");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const exists = get<{ id: number }>(
    "SELECT id FROM classes WHERE name = ? AND academic_year_id = ? AND school_id = ?",
    [name, yearId, SID]
  );
  if (exists) return fail("duplicate", 409, "class_name_exists");

  const id = tx(() => {
    run(
      `INSERT INTO classes (name, grade_level_id, academic_year_id, room, capacity, homeroom_teacher_id, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        name,
        levelId,
        yearId,
        body.room?.trim() || null,
        Number(body.capacity) > 0 ? Number(body.capacity) : 30,
        Number(body.homeroom_teacher_id) || null,
        user.is_demo ? 1 : 0,
        SID,
      ]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "classes", "create", "applied", id]
    );
  }
  auditLog(user.id, "create", "class", id, { name, grade_level_id: levelId, academic_year_id: yearId });
  return ok({ id }, 201);
}
