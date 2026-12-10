import { NextResponse } from "next/server";
import { all } from "./db";

/**
 * Timetable conflict engine (server-side, authoritative).
 * Two sessions overlap when, on the same weekday of the same academic year:
 *   a.start < b.end AND a.end > b.start  (HH:MM strings compare lexicographically).
 * An overlap is a conflict when it involves the same teacher, the same class,
 * or the same room (rooms are only compared when both sides are non-null).
 */

export interface ConflictDetail {
  day: number;
  start: string;
  end: string;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  class_name: string;
  teacher_name: string;
  room: string | null;
}

interface ConflictRow {
  id: number;
  class_id: number;
  teacher_id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string | null;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  class_name: string;
  teacher_name: string;
}

/** Find the first conflicting session for a (possibly new) slot. excludeId for PATCH.
 *  schoolId scopes the search to the acting school (default 1 = legacy callers). */
export function findConflict(
  academicYearId: number,
  day: number,
  start: string,
  end: string,
  classId: number,
  teacherId: number,
  room: string | null,
  excludeId = 0,
  schoolId = 1
): { kind: string; detail: ConflictDetail } | null {
  const params: unknown[] = [academicYearId, day, end, start, classId, teacherId];
  let roomClause = "";
  if (room) {
    roomClause = " OR (ts.room IS NOT NULL AND ts.room = ?)";
    params.push(room);
  }
  const excl = excludeId ? " AND ts.id != ?" : "";
  if (excludeId) params.push(excludeId);
  params.push(schoolId);

  const rows = all<ConflictRow>(
    `SELECT ts.id, ts.class_id, ts.teacher_id, ts.day_of_week, ts.start_time, ts.end_time, ts.room,
       s.name_ar subject_ar, s.name_fr subject_fr, s.name_en subject_en,
       c.name class_name, t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     JOIN classes c ON c.id = ts.class_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.academic_year_id = ? AND ts.day_of_week = ?
       AND ts.start_time < ? AND ts.end_time > ?
       AND (ts.class_id = ? OR ts.teacher_id = ?${roomClause})${excl} AND ts.school_id = ?`,
    params
  );

  for (const row of rows) {
    // classification priority: class > teacher > room
    const kind =
      row.class_id === classId ? "classConflict" : row.teacher_id === teacherId ? "teacherConflict" : "roomConflict";
    return {
      kind,
      detail: {
        day: row.day_of_week,
        start: row.start_time,
        end: row.end_time,
        subject_ar: row.subject_ar,
        subject_fr: row.subject_fr,
        subject_en: row.subject_en,
        class_name: row.class_name,
        teacher_name: row.teacher_name,
        room: row.room,
      },
    };
  }
  return null;
}

/**
 * 409 response with a machine-readable message: `kind:JSON detail`.
 * The client parses it to render a localized conflict message.
 */
export function conflictResponse(kind: string, detail: ConflictDetail): NextResponse {
  return NextResponse.json(
    { ok: false, code: "conflict", message: `${kind}:${JSON.stringify(detail)}` },
    { status: 409 }
  );
}
