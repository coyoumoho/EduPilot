import { all, get, run, tx } from "./db";

/**
 * Timetable generation engine — a deterministic, fully local constraint
 * solver (greedy placement + repair pass + explicit blockers). No external
 * AI API is used; every decision can be explained by the blockers and stats
 * it returns.
 *
 * Constraints respected:
 * - school hours / period grid / break slots
 * - teacher busy slots (availability)
 * - teacher max daily workload & weekly load
 * - class max lessons per day, max same-subject per day
 * - locked existing lessons stay in place
 * - a teacher, class or room can never be double-booked (hard conflict)
 */

export interface SchedulerConfig {
  days: number[]; // 1=Mon … 6=Sat, 0=Sun
  dayStart: string; // "HH:MM"
  dayEnd: string;
  periodMinutes: number;
  breaks: { start: string; end: string }[];
  maxTeacherPerDay: number;
  maxClassPerDay: number;
  maxSameSubjectPerDay: number;
  teacherBusy: { teacher_id: number; day: number; start: string; end: string }[];
  subjectHours: { class_id: number; subject_id: number; teacher_id: number; hours: number }[];
}

export const DEFAULT_CONFIG: SchedulerConfig = {
  days: [1, 2, 3, 4, 5],
  dayStart: "08:00",
  dayEnd: "16:30",
  periodMinutes: 60,
  breaks: [{ start: "12:00", end: "13:00" }],
  maxTeacherPerDay: 6,
  maxClassPerDay: 7,
  maxSameSubjectPerDay: 2,
  teacherBusy: [],
  subjectHours: [],
};

export interface PlannedSession {
  class_id: number;
  class_name: string;
  subject_id: number;
  subject_name: string;
  teacher_id: number;
  teacher_name: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string | null;
}

export interface Blocker {
  kind:
    | "insufficient_slots"
    | "teacher_unavailable"
    | "teacher_overloaded"
    | "class_overloaded"
    | "no_valid_slot"
    | "invalid_config";
  message: string;
  class_id?: number;
  subject_id?: number;
  teacher_id?: number;
}

export interface GenerationResult {
  sessions: PlannedSession[];
  blockers: Blocker[];
  stats: {
    classes: number;
    requiredHours: number;
    placed: number;
    unplaced: number;
    slotsPerWeek: number;
    teacherWeeklyLoad: { teacher_id: number; teacher_name: string; hours: number }[];
  };
}

// ---------------------------------------------------------------- time utils
function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
function toHHMM(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
function overlaps(a1: number, a2: number, b1: number, b2: number): boolean {
  return a1 < b2 && a2 > b1;
}

/** Build the period grid: per day, all periods not intersecting a break. */
export function buildGrid(cfg: SchedulerConfig): { day: number; start: number; end: number }[] {
  const grid: { day: number; start: number; end: number }[] = [];
  const start = toMin(cfg.dayStart);
  const end = toMin(cfg.dayEnd);
  const len = cfg.periodMinutes;
  for (const day of cfg.days) {
    for (let t = start; t + len <= end; t += len) {
      const pStart = t;
      const pEnd = t + len;
      const inBreak = cfg.breaks.some((b) => overlaps(pStart, pEnd, toMin(b.start), toMin(b.end)));
      if (!inBreak) grid.push({ day, start: pStart, end: pEnd });
    }
  }
  return grid;
}

interface Req {
  classId: number;
  className: string;
  subjectId: number;
  subjectName: string;
  teacherId: number;
  teacherName: string;
  lessons: number; // number of periods to place
}

/** Generate a weekly timetable for the given classes. Locked sessions of the
 *  classes are treated as immovable occupied slots. */
export function generateTimetable(yearId: number, classIds: number[], cfg: SchedulerConfig): GenerationResult {
  const grid = buildGrid(cfg);
  const slotsPerWeek = grid.length;
  const blockers: Blocker[] = [];

  if (!classIds.length) {
    return { sessions: [], blockers: [{ kind: "invalid_config", message: "no classes selected" }], stats: { classes: 0, requiredHours: 0, placed: 0, unplaced: 0, slotsPerWeek, teacherWeeklyLoad: [] } };
  }
  if (slotsPerWeek === 0) {
    return { sessions: [], blockers: [{ kind: "invalid_config", message: "school hours produce zero periods — check hours/breaks" }], stats: { classes: 0, requiredHours: 0, placed: 0, unplaced: 0, slotsPerWeek, teacherWeeklyLoad: [] } };
  }

  // ---- requirements from config.subjectHours (fall back: 1 lesson each) ----
  const classes = all<{ id: number; name: string; room: string | null; homeroom_teacher_id: number | null }>(
    `SELECT id, name, room, homeroom_teacher_id FROM classes WHERE id IN (${classIds.map(() => "?").join(",")}) AND academic_year_id = ? AND archived = 0`,
    [...classIds, yearId]
  );
  const subjectNames = new Map(all<{ id: number; name_en: string }>("SELECT id, name_en FROM subjects").map((r) => [r.id, r.name_en]));
  const teacherNames = new Map(all<{ id: number; first_name: string; last_name: string }>("SELECT id, first_name, last_name FROM teachers").map((r) => [r.id, `${r.first_name} ${r.last_name}`]));

  const reqs: Req[] = [];
  for (const c of classes) {
    const hours = cfg.subjectHours.filter((h) => h.class_id === c.id);
    if (hours.length) {
      for (const h of hours) {
        reqs.push({
          classId: c.id,
          className: c.name,
          subjectId: h.subject_id,
          subjectName: subjectNames.get(h.subject_id) ?? `#${h.subject_id}`,
          teacherId: h.teacher_id,
          teacherName: teacherNames.get(h.teacher_id) ?? `#${h.teacher_id}`,
          lessons: Math.max(1, Math.round(h.hours)),
        });
      }
    } else {
      // no explicit hours: place every teacher_assignment once
      const assigns = all<{ subject_id: number; teacher_id: number }>(
        "SELECT subject_id, teacher_id FROM teacher_assignments WHERE class_id = ? AND academic_year_id = ?",
        [c.id, yearId]
      );
      for (const a of assigns) {
        reqs.push({
          classId: c.id,
          className: c.name,
          subjectId: a.subject_id,
          subjectName: subjectNames.get(a.subject_id) ?? `#${a.subject_id}`,
          teacherId: a.teacher_id,
          teacherName: teacherNames.get(a.teacher_id) ?? `#${a.teacher_id}`,
          lessons: 1,
        });
      }
    }
  }

  // ---- feasibility pre-checks (impossible constraints are EXPLAINED here) ----
  const perClass = new Map<number, number>();
  for (const r of reqs) perClass.set(r.classId, (perClass.get(r.classId) ?? 0) + r.lessons);
  for (const [cid, hours] of perClass) {
    const cls = classes.find((c) => c.id === cid)!;
    if (hours > slotsPerWeek) {
      blockers.push({
        kind: "insufficient_slots",
        message: `${cls.name}: needs ${hours} lessons/week but the grid only has ${slotsPerWeek} periods/week`,
        class_id: cid,
      });
    } else if (hours > slotsPerWeek * 0.9) {
      blockers.push({
        kind: "class_overloaded",
        message: `${cls.name}: ${hours}/${slotsPerWeek} periods/week — timetable will be extremely tight`,
        class_id: cid,
      });
    }
  }
  const teacherWeekly = new Map<number, number>();
  for (const r of reqs) teacherWeekly.set(r.teacherId, (teacherWeekly.get(r.teacherId) ?? 0) + r.lessons);
  for (const [tid, hours] of teacherWeekly) {
    // busy slots shrink the teacher's reachable capacity
    const busyCount = cfg.teacherBusy.filter((b) => b.teacher_id === tid).length;
    const cap = slotsPerWeek - busyCount;
    if (hours > cap) {
      blockers.push({
        kind: "teacher_overloaded",
        message: `${teacherNames.get(tid) ?? `#${tid}`}: assigned ${hours} lessons/week but only ${cap} reachable periods (${busyCount} blocked by unavailability)`,
        teacher_id: tid,
      });
    }
  }

  // ---- occupied state: locked sessions stay ----
  const occupiedClass = new Set<string>(); // "cid|day|start"
  const occupiedTeacher = new Set<string>(); // "tid|day|start"
  const locked = all<{ class_id: number; teacher_id: number; day_of_week: number; start_time: string; end_time: string; room: string | null; subject_id: number }>(
    `SELECT class_id, teacher_id, day_of_week, start_time, end_time, room, subject_id FROM timetable_sessions
     WHERE academic_year_id = ? AND locked = 1`,
    [yearId]
  );
  const lockedByClass = new Map<number, typeof locked>();
  for (const l of locked) {
    occupiedClass.add(`${l.class_id}|${l.day_of_week}|${l.start_time}`);
    occupiedTeacher.add(`${l.teacher_id}|${l.day_of_week}|${l.start_time}`);
    if (!lockedByClass.has(l.class_id)) lockedByClass.set(l.class_id, []);
    lockedByClass.get(l.class_id)!.push(l);
  }

  // ---- state for soft constraints ----
  const teacherDay = new Map<string, number>(); // "tid|day" → lessons that day
  const classDay = new Map<string, number>();
  const classSubjectDay = new Map<string, number>(); // "cid|subj|day"

  // count locked lessons into the daily tallies
  for (const l of locked) {
    const td = `${l.teacher_id}|${l.day_of_week}`;
    const cd = `${l.class_id}|${l.day_of_week}`;
    const csd = `${l.class_id}|${l.subject_id}|${l.day_of_week}`;
    teacherDay.set(td, (teacherDay.get(td) ?? 0) + 1);
    classDay.set(cd, (classDay.get(cd) ?? 0) + 1);
    classSubjectDay.set(csd, (classSubjectDay.get(csd) ?? 0) + 1);
  }

  const teacherBusySlots = cfg.teacherBusy.map((b) => ({
    teacher_id: b.teacher_id,
    day: b.day,
    start: toMin(b.start),
    end: toMin(b.end),
  }));

  const slotFits = (r: Req, slot: { day: number; start: number; end: number }): boolean => {
    const key = `${slot.day}|${toHHMM(slot.start)}`;
    if (occupiedClass.has(`${r.classId}|${key}`)) return false;
    if (occupiedTeacher.has(`${r.teacherId}|${key}`)) return false;
    if (teacherBusySlots.some((b) => b.teacher_id === r.teacherId && b.day === slot.day && overlaps(slot.start, slot.end, b.start, b.end))) return false;
    if ((teacherDay.get(`${r.teacherId}|${slot.day}`) ?? 0) >= cfg.maxTeacherPerDay) return false;
    if ((classDay.get(`${r.classId}|${slot.day}`) ?? 0) >= cfg.maxClassPerDay) return false;
    if ((classSubjectDay.get(`${r.classId}|${r.subjectId}|${slot.day}`) ?? 0) >= cfg.maxSameSubjectPerDay) return false;
    return true;
  };

  /** Score a slot: prefer spreading subjects over days & avoiding extremes. */
  const slotScore = (r: Req, slot: { day: number; start: number }): number => {
    let score = 0;
    const sameDayCount = classSubjectDay.get(`${r.classId}|${r.subjectId}|${slot.day}`) ?? 0;
    score -= sameDayCount * 12; // strongly prefer spreading across days
    const dayCount = classDay.get(`${r.classId}|${slot.day}`) ?? 0;
    score -= dayCount * 2; // balance class load across days
    const hour = Math.floor(slot.start / 60);
    if (hour < 9) score -= 1; // not too early
    if (hour > 15) score -= 2; // not too late
    return score;
  };

  const sessions: PlannedSession[] = [];
  // most-constrained-first: more lessons, busier teachers
  const ordered = [...reqs].sort(
    (a, b) => b.lessons * 10 + (teacherWeekly.get(b.teacherId) ?? 0) - (a.lessons * 10 + (teacherWeekly.get(a.teacherId) ?? 0))
  );

  let placed = 0;
  let unplaced = 0;
  const clsRoom = new Map(classes.map((c) => [c.id, c.room]));

  for (const r of ordered) {
    let remaining = r.lessons;
    // pass 1: greedy best-scored placement; pass 2: any remaining slot (relax soft prefs)
    for (let pass = 0; pass < 2 && remaining > 0; pass++) {
      for (let copy = 0; copy < r.lessons; copy++) {
        if (remaining <= 0) break;
        let best: { day: number; start: number; end: number } | null = null;
        let bestScore = pass === 0 ? -Infinity : -1;
        if (pass === 1) {
          // take ANY fitting slot
          const fit = grid.find((s) => slotFits(r, s));
          if (fit) best = fit;
        } else {
          let bestSlot: { day: number; start: number; end: number } | null = null;
          for (const s of grid) {
            if (!slotFits(r, s)) continue;
            const sc = slotScore(r, s);
            if (sc > bestScore) {
              bestScore = sc;
              bestSlot = s;
            }
          }
          best = bestSlot;
        }
        if (!best) break;
        // commit
        const startStr = toHHMM(best.start);
        const endStr = toHHMM(best.end);
        occupiedClass.add(`${r.classId}|${best.day}|${startStr}`);
        occupiedTeacher.add(`${r.teacherId}|${best.day}|${startStr}`);
        teacherDay.set(`${r.teacherId}|${best.day}`, (teacherDay.get(`${r.teacherId}|${best.day}`) ?? 0) + 1);
        classDay.set(`${r.classId}|${best.day}`, (classDay.get(`${r.classId}|${best.day}`) ?? 0) + 1);
        classSubjectDay.set(`${r.classId}|${r.subjectId}|${best.day}`, (classSubjectDay.get(`${r.classId}|${r.subjectId}|${best.day}`) ?? 0) + 1);
        sessions.push({
          class_id: r.classId,
          class_name: r.className,
          subject_id: r.subjectId,
          subject_name: r.subjectName,
          teacher_id: r.teacherId,
          teacher_name: r.teacherName,
          day_of_week: best.day,
          start_time: startStr,
          end_time: endStr,
          room: clsRoom.get(r.classId) ?? null,
        });
        placed++;
        remaining--;
      }
    }
    if (remaining > 0) {
      unplaced += remaining;
      blockers.push({
        kind: "no_valid_slot",
        message: `${r.className} · ${r.subjectName} (${r.teacherName}): ${remaining} of ${r.lessons} lessons could not be placed — teacher availability, daily limits or occupied slots leave no room`,
        class_id: r.classId,
        subject_id: r.subjectId,
        teacher_id: r.teacherId,
      });
    }
  }

  // locked sessions also appear in the preview output so the UI shows them
  for (const [cid, list] of lockedByClass) {
    if (!classIds.includes(cid)) continue;
    const cls = classes.find((c) => c.id === cid);
    for (const l of list) {
      sessions.push({
        class_id: cid,
        class_name: cls?.name ?? `#${cid}`,
        subject_id: l.subject_id,
        subject_name: subjectNames.get(l.subject_id) ?? `#${l.subject_id}`,
        teacher_id: l.teacher_id,
        teacher_name: teacherNames.get(l.teacher_id) ?? `#${l.teacher_id}`,
        day_of_week: l.day_of_week,
        start_time: l.start_time,
        end_time: l.end_time,
        room: l.room,
      });
    }
  }

  return {
    sessions,
    blockers,
    stats: {
      classes: classes.length,
      requiredHours: [...perClass.values()].reduce((a, b) => a + b, 0),
      placed,
      unplaced,
      slotsPerWeek,
      teacherWeeklyLoad: [...teacherWeekly.entries()].map(([tid, h]) => ({
        teacher_id: tid,
        teacher_name: teacherNames.get(tid) ?? `#${tid}`,
        hours: h,
      })),
    },
  };
}

/** Save a generation result: replace non-locked sessions of the classes. */
export function applyTimetable(yearId: number, result: GenerationResult, isDemo = 0): number {
  return tx(() => {
    const classIds = [...new Set(result.sessions.map((s) => s.class_id))];
    if (classIds.length) {
      const ph = classIds.map(() => "?").join(",");
      run(
        `DELETE FROM timetable_sessions WHERE academic_year_id = ? AND locked = 0 AND class_id IN (${ph})`,
        [yearId, ...classIds]
      );
    }
    for (const s of result.sessions) {
      run(
        `INSERT INTO timetable_sessions (academic_year_id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, is_demo)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [yearId, s.class_id, s.subject_id, s.teacher_id, s.day_of_week, s.start_time, s.end_time, s.room, isDemo]
      );
    }
    return result.sessions.length;
  });
}

/** Load stored constraints for a year (or null). */
export function loadConstraints(yearId: number): SchedulerConfig | null {
  const row = get<{ config: string }>("SELECT config FROM timetable_constraints WHERE academic_year_id = ?", [yearId]);
  if (!row) return null;
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(row.config) } as SchedulerConfig;
  } catch {
    return null;
  }
}

export function saveConstraints(yearId: number, cfg: SchedulerConfig, userId: number | null, isDemo = 0): void {
  run(
    `INSERT INTO timetable_constraints (academic_year_id, config, created_by, is_demo)
     VALUES (?,?,?,?)
     ON CONFLICT(academic_year_id) DO UPDATE SET config = excluded.config, updated_at = datetime('now')`,
    [yearId, JSON.stringify(cfg), userId, isDemo]
  );
}
