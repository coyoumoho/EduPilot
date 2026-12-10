import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

interface SessionRow {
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

interface ConflictPair {
  kind: "teacher" | "class" | "room";
  a: {
    id: number;
    day: number;
    start: string;
    end: string;
    subject_ar: string;
    subject_fr: string;
    subject_en: string;
    class_name: string;
    teacher_name: string;
    room: string | null;
  };
  b: {
    id: number;
    day: number;
    start: string;
    end: string;
    subject_ar: string;
    subject_fr: string;
    subject_en: string;
    class_name: string;
    teacher_name: string;
    room: string | null;
  };
}

/** GET /api/timetable/conflicts?academic_year_id= — full conflict report for the
 *  current (or given) year: every pair of overlapping sessions by teacher / class / room. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const yearId = Number(req.nextUrl.searchParams.get("academic_year_id")) || currentAcademicYearId(SID) || -1;
  const sessions = all<SessionRow>(
    `SELECT ts.id, ts.class_id, ts.teacher_id, ts.day_of_week, ts.start_time, ts.end_time, ts.room,
       s.name_ar subject_ar, s.name_fr subject_fr, s.name_en subject_en,
       c.name class_name, t.first_name || ' ' || t.last_name teacher_name
     FROM timetable_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     JOIN classes c ON c.id = ts.class_id
     JOIN teachers t ON t.id = ts.teacher_id
     WHERE ts.academic_year_id = ? AND ts.school_id = ?
     ORDER BY ts.day_of_week, ts.start_time, ts.id`,
    [yearId, SID]
  );

  const conflicts: ConflictPair[] = [];
  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const a = sessions[i];
      const b = sessions[j];
      if (a.day_of_week !== b.day_of_week) continue;
      // overlap: a.start < b.end AND a.end > b.start
      if (!(a.start_time < b.end_time && a.end_time > b.start_time)) continue;
      const kinds: ConflictPair["kind"][] = [];
      if (a.teacher_id === b.teacher_id) kinds.push("teacher");
      if (a.class_id === b.class_id) kinds.push("class");
      if (a.room && b.room && a.room === b.room) kinds.push("room");
      for (const kind of kinds) {
        conflicts.push({
          kind,
          a: {
            id: a.id, day: a.day_of_week, start: a.start_time, end: a.end_time,
            subject_ar: a.subject_ar, subject_fr: a.subject_fr, subject_en: a.subject_en,
            class_name: a.class_name, teacher_name: a.teacher_name, room: a.room,
          },
          b: {
            id: b.id, day: b.day_of_week, start: b.start_time, end: b.end_time,
            subject_ar: b.subject_ar, subject_fr: b.subject_fr, subject_en: b.subject_en,
            class_name: b.class_name, teacher_name: b.teacher_name, room: b.room,
          },
        });
      }
    }
  }

  return ok({ count: conflicts.length, conflicts });
}
