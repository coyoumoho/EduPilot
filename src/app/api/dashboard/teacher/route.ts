import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { currentAcademicYearId, schoolToday, getSettings } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/** Teacher dashboard — today's sessions, next lesson, assigned classes,
 *  pending attendance, recent homework, weekly workload and a pending-grade
 *  hint. Teacher scope only (admins have their own dashboard). All data is
 *  the teacher's own (assignments/timetable rows of their school). */

/** "HH:MM" now in the school timezone. */
function schoolNowTime(schoolId: number = 1): string {
  const tz = getSettings(schoolId).tz || "Africa/Casablanca";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour12: false, hour: "2-digit", minute: "2-digit" }).format(new Date());
}

/** day-of-week of a YYYY-MM-DD date (0=Sunday .. 6=Saturday — matches the DB). */
function dowOf(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "teacher" || !user.teacher_id) return fail("forbidden", 403);

  const teacherId = user.teacher_id;
  const SID = schoolIdOf(user);
  const yearId = currentAcademicYearId(SID);
  const today = schoolToday(SID);
  const dow = dowOf(today);
  const nowTime = schoolNowTime(SID);

  // ---- today's sessions (ordered by start time) ----
  const sessions = all<{
    id: number;
    start_time: string;
    end_time: string;
    room: string | null;
    subject_id: number;
    subject_ar: string;
    subject_en: string;
    subject_fr: string;
    class_id: number;
    class_name: string;
  }>(
    `SELECT ts.id, ts.start_time, ts.end_time, ts.room,
       ts.subject_id, s.name_ar subject_ar, s.name_en subject_en, s.name_fr subject_fr,
       ts.class_id, c.name class_name
     FROM timetable_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     JOIN classes c ON c.id = ts.class_id
     WHERE ts.teacher_id = ? AND ts.day_of_week = ? ${yearId ? "AND ts.academic_year_id = ?" : ""}
     ORDER BY ts.start_time, ts.id`,
    yearId ? [teacherId, dow, yearId] : [teacherId, dow]
  );

  // next lesson still to come today
  const nextLesson = sessions.find((s) => s.start_time >= nowTime) ?? null;

  // ---- assigned classes with student counts ----
  const classes = all<{ id: number; name: string; level_name: string; room: string | null; students: number }>(
    `SELECT DISTINCT c.id, c.name, c.room, gl.name level_name,
       (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.status = 'active') students
     FROM teacher_assignments ta
     JOIN classes c ON c.id = ta.class_id
     JOIN grade_levels gl ON gl.id = c.grade_level_id
     WHERE ta.teacher_id = ? AND ta.academic_year_id = ?
     ORDER BY gl.level_order, c.name`,
    [teacherId, yearId ?? -1]
  );

  // ---- pending attendance: assigned classes without any record today ----
  const pendingAttendance = all<{ class_id: number; class_name: string }>(
    `SELECT c.id class_id, c.name class_name FROM classes c
     WHERE c.id IN (SELECT DISTINCT class_id FROM teacher_assignments WHERE teacher_id = ? AND academic_year_id = ?)
       AND NOT EXISTS (SELECT 1 FROM attendance_records ar WHERE ar.class_id = c.id AND ar.date = ?)
     ORDER BY c.name`,
    [teacherId, yearId ?? -1, today]
  );

  // ---- recent homework (their own, newest 5) ----
  const recentHomework = all<{
    id: number;
    title: string;
    due_date: string;
    status: string;
    class_name: string;
    subject_ar: string;
    subject_en: string;
    subject_fr: string;
  }>(
    `SELECT a.id, a.title, a.due_date, a.status, c.name class_name,
       s.name_ar subject_ar, s.name_en subject_en, s.name_fr subject_fr
     FROM assignments a
     JOIN classes c ON c.id = a.class_id
     JOIN subjects s ON s.id = a.subject_id
     WHERE a.teacher_id = ?
     ORDER BY a.id DESC LIMIT 5`,
    [teacherId]
  );

  // ---- weekly workload: total minutes of timetable sessions → hours ----
  const times = all<{ start_time: string; end_time: string }>(
    `SELECT start_time, end_time FROM timetable_sessions
     WHERE teacher_id = ? ${yearId ? "AND academic_year_id = ?" : ""}`,
    yearId ? [teacherId, yearId] : [teacherId]
  );
  let minutes = 0;
  for (const t of times) {
    const [sh, sm] = t.start_time.split(":").map(Number);
    const [eh, em] = t.end_time.split(":").map(Number);
    minutes += eh * 60 + em - (sh * 60 + sm);
  }
  const weeklyHours = Number((minutes / 60).toFixed(1));

  // ---- pending grade subjects: taught (class, subject) pairs without any
  //      grade in the current term ----
  const term = get<{ id: number; name: string }>(
    `SELECT id, name FROM terms WHERE academic_year_id = ?
     ORDER BY (CASE WHEN date(?) BETWEEN start_date AND end_date THEN 0 ELSE 1 END), start_date DESC, id DESC LIMIT 1`,
    [yearId ?? -1, today]
  );
  const termId = term?.id ?? null;
  const pendingGrades = termId
    ? all<{ class_id: number; class_name: string; subject_id: number; subject_ar: string; subject_en: string; subject_fr: string }>(
        `SELECT ta.class_id, c.name class_name, ta.subject_id, s.name_ar subject_ar, s.name_en subject_en, s.name_fr subject_fr
         FROM teacher_assignments ta
         JOIN classes c ON c.id = ta.class_id
         JOIN subjects s ON s.id = ta.subject_id
         WHERE ta.teacher_id = ? AND ta.academic_year_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM grades g
             WHERE g.class_id = ta.class_id AND g.subject_id = ta.subject_id AND g.term_id = ?
           )
         ORDER BY c.name, s.name_ar`,
        [teacherId, yearId ?? -1, termId]
      )
    : [];

  return ok({
    today,
    dow,
    teacher_name: user.full_name,
    sessions,
    nextLesson,
    classes,
    pendingAttendance,
    recentHomework,
    weeklyHours,
    pendingGrades: { term, subjects: pendingGrades, count: pendingGrades.length },
  });
}
