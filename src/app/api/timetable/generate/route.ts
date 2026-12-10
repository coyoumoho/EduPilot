import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { run } from "@/lib/db";
import { generateTimetable, applyTimetable, loadConstraints, DEFAULT_CONFIG, type SchedulerConfig } from "@/lib/scheduler";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/**
 * POST /api/timetable/generate — generate (and optionally apply) a weekly
 * timetable for the selected classes of a year.
 *
 * Body: { year_id?, class_ids: number[], apply?: boolean, config?: partial }
 * - Without `apply`: returns a PREVIEW (sessions + blockers + stats); nothing
 *   is saved. Blockers explain any impossible constraints.
 * - With `apply: true`: replaces the non-locked sessions of the selected
 *   classes with the generated ones (locked lessons stay in place), inside a
 *   transaction, with audit logging.
 * Perm: timetable.manage (administration).
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "timetable.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const body = (await req.json().catch(() => null)) as
    | { year_id?: number; class_ids?: number[]; apply?: boolean; config?: Partial<SchedulerConfig>; clientUuid?: string }
    | null;
  const yearId = Number(body?.year_id) || currentAcademicYearId(SID) || -1;
  const classIds = (body?.class_ids ?? []).map(Number).filter((n) => n > 0);
  if (!classIds.length) return fail("bad_request", 400, "missing_classes");

  const stored = loadConstraints(yearId) ?? DEFAULT_CONFIG;
  const cfg: SchedulerConfig = { ...stored, ...(body?.config ?? {}) };
  // sanity: normalize config values
  cfg.periodMinutes = Math.min(Math.max(cfg.periodMinutes || 60, 30), 120);
  cfg.days = cfg.days.filter((d) => d >= 0 && d <= 6);

  const result = generateTimetable(yearId, classIds, cfg);

  // record the generation attempt (draft or failed state) for history
  let generationId = 0;
  try {
    const res = run(
      `INSERT INTO timetable_generations (academic_year_id, class_ids, params, status, result, blocker_count, created_by, client_uuid)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        yearId,
        JSON.stringify(classIds),
        JSON.stringify({ config: cfg }),
        body?.apply ? "applied" : result.blockers.length ? "failed" : "draft",
        JSON.stringify({ stats: result.stats, blockers: result.blockers }),
        result.blockers.length,
        user.id,
        body?.clientUuid ?? null,
      ]
    );
    generationId = Number(res.lastInsertRowid);
  } catch {
    /* generation history is best-effort */
  }

  if (!body?.apply) {
    return ok({ preview: true, generationId, yearId, config: cfg, ...result });
  }

  // applying with hard blockers is refused — the explanation is in blockers
  const hard = result.blockers.filter((b) => b.kind === "no_valid_slot" || b.kind === "insufficient_slots" || b.kind === "invalid_config");
  if (hard.length) {
    run("UPDATE timetable_generations SET status = 'failed' WHERE id = ?", [generationId]);
    return fail("generation_blocked", 409, `${hard.length} unplaced lessons — see blockers`);
  }

  const inserted = applyTimetable(yearId, result, user.is_demo ? 1 : 0);
  auditLog(user.id, "update", "timetable", yearId, {
    action: "generation_applied",
    classes: classIds.length,
    sessions: inserted,
    generationId,
  });
  return ok({ applied: true, inserted, generationId, blockers: result.blockers, stats: result.stats });
}
