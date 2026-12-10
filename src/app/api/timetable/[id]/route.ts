import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { findConflict, conflictResponse } from "@/lib/timetable";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

interface SessionPatch {
  class_id?: number;
  subject_id?: number;
  teacher_id?: number;
  day_of_week?: number;
  start_time?: string;
  end_time?: string;
  room?: string | null;
  term_id?: number | null;
  locked?: boolean;
  clientUuid?: string;
  deviceId?: string;
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** PATCH /api/timetable/[id] — update a session with the same conflict check
 *  (excluding itself). `locked: true/false` toggles the lesson lock without
 *  touching the slot; locked lessons are kept by the generator and protected
 *  from manual edits/deletion. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const sessionId = Number(id) || 0;
  const body = (await req.json()) as SessionPatch;
  const SID = schoolIdOf(user);

  const current = get<{
    class_id: number;
    subject_id: number;
    teacher_id: number;
    day_of_week: number;
    start_time: string;
    end_time: string;
    room: string | null;
    term_id: number | null;
    academic_year_id: number;
    locked: number;
    school_id: number;
  }>("SELECT * FROM timetable_sessions WHERE id = ?", [sessionId]);
  if (!current || current.school_id !== SID) return fail("not_found", 404);

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  // ---- pure lock toggle: no slot change, no conflict check needed ----
  const wantsLockToggle = body.locked !== undefined && body.class_id === undefined && body.subject_id === undefined
    && body.teacher_id === undefined && body.day_of_week === undefined && body.start_time === undefined
    && body.end_time === undefined && body.room === undefined && body.term_id === undefined;
  if (wantsLockToggle) {
    run("UPDATE timetable_sessions SET locked = ? WHERE id = ? AND school_id = ?", [body.locked ? 1 : 0, sessionId, SID]);
    if (body.clientUuid) {
      run(
        "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
        [user.id, body.deviceId ?? null, body.clientUuid, "timetable", "update", "applied", sessionId]
      );
    }
    auditLog(user.id, "update", "timetable_session", sessionId, { locked: body.locked ? 1 : 0 });
    return ok({ id: sessionId, locked: body.locked ? 1 : 0 });
  }

  // locked lessons cannot be moved or edited until unlocked
  if (current.locked && !wantsLockToggle) {
    return fail("locked_lesson", 409, "unlock the lesson before editing it");
  }

  // merge with current values, then validate the effective slot
  const classId = body.class_id !== undefined ? Number(body.class_id) || 0 : current.class_id;
  const subjectId = body.subject_id !== undefined ? Number(body.subject_id) || 0 : current.subject_id;
  const teacherId = body.teacher_id !== undefined ? Number(body.teacher_id) || 0 : current.teacher_id;
  const day = body.day_of_week !== undefined ? Number(body.day_of_week) || 0 : current.day_of_week;
  const start = body.start_time !== undefined ? String(body.start_time).trim() : current.start_time;
  const end = body.end_time !== undefined ? String(body.end_time).trim() : current.end_time;
  const room =
    body.room !== undefined ? (body.room ? String(body.room).trim() : null) : current.room;
  const termId = body.term_id !== undefined ? Number(body.term_id) || null : current.term_id;

  if (!classId || !subjectId || !teacherId) return fail("bad_request", 400, "missing_fields");
  if (day < 1 || day > 6) return fail("bad_request", 400, "invalid_day");
  if (!TIME_RE.test(start) || !TIME_RE.test(end)) return fail("bad_request", 400, "invalid_time");
  if (end <= start) return fail("bad_request", 400, "end_before_start");

  const yearId =
    classId === current.class_id
      ? current.academic_year_id
      : (get<{ academic_year_id: number }>(
          "SELECT academic_year_id FROM classes WHERE id = ? AND school_id = ?",
          [classId, SID]
        )?.academic_year_id ?? 0);
  if (!yearId) return fail("not_found", 404, "class_not_found");

  // conflict detection excluding this session itself
  const conflict = findConflict(yearId, day, start, end, classId, teacherId, room, sessionId, SID);
  if (conflict) return conflictResponse(conflict.kind, conflict.detail);

  run(
    `UPDATE timetable_sessions SET class_id = ?, subject_id = ?, teacher_id = ?, day_of_week = ?,
       start_time = ?, end_time = ?, room = ?, term_id = ?
     WHERE id = ? AND school_id = ?`,
    [classId, subjectId, teacherId, day, start, end, room, termId, sessionId, SID]
  );
  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "timetable", "update", "applied", sessionId]
    );
  }
  auditLog(user.id, "update", "timetable_session", sessionId, { day_of_week: day, start_time: start, end_time: end });
  return ok({ id: sessionId });
}

/** DELETE /api/timetable/[id] — remove a session. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const { id } = await ctx.params;
  const sessionId = Number(id) || 0;
  const SID = schoolIdOf(user);

  const current = get<{ class_id: number; day_of_week: number; start_time: string; locked: number; school_id: number }>(
    "SELECT class_id, day_of_week, start_time, locked, school_id FROM timetable_sessions WHERE id = ?",
    [sessionId]
  );
  if (!current || current.school_id !== SID) return fail("not_found", 404);
  if (current.locked) return fail("locked_lesson", 409, "unlock the lesson before deleting it");

  run("DELETE FROM timetable_sessions WHERE id = ? AND school_id = ?", [sessionId, SID]);
  auditLog(user.id, "delete", "timetable_session", sessionId, {
    class_id: current.class_id,
    day_of_week: current.day_of_week,
    start_time: current.start_time,
  });
  return ok({ id: sessionId });
}
