import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { currentAcademicYearId, setSetting } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

/** GET /api/academic-years — years with term counts, classes counts and current
 *  flag; terms and grade levels included for the academics console. */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const SID = schoolIdOf(user);

  const years = all(
    `SELECT ay.id, ay.name, ay.start_date, ay.end_date, ay.is_current,
       (SELECT COUNT(*) FROM terms t WHERE t.academic_year_id = ay.id) terms_count,
       (SELECT COUNT(*) FROM classes c WHERE c.academic_year_id = ay.id AND c.archived = 0) classes_count
     FROM academic_years ay
     WHERE ay.school_id = ?
     ORDER BY ay.start_date DESC`,
    [SID]
  );
  const terms = all(
    "SELECT id, academic_year_id, name, start_date, end_date FROM terms WHERE school_id = ? ORDER BY start_date, id",
    [SID]
  );
  const levels = all("SELECT id, name, level_order FROM grade_levels WHERE school_id = ? ORDER BY level_order", [SID]);
  return ok({ years, terms, levels, currentYearId: currentAcademicYearId(SID) });
}

interface TermInput {
  name?: string;
  start_date?: string;
  end_date?: string;
}

interface YearBody {
  // create / update_year
  id?: number;
  name?: string;
  start_date?: string;
  end_date?: string;
  terms?: TermInput[];
  // actions
  action?: "set_current" | "add_term" | "delete_term" | "add_level" | "delete_level" | "update_year";
  academic_year_id?: number;
  term_id?: number;
  level_id?: number;
  level_order?: number;
  clientUuid?: string;
  deviceId?: string;
}

function dupCheck(clientUuid?: string): boolean {
  if (!clientUuid) return false;
  return !!get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [clientUuid]);
}

function logSync(userId: number, entity: string, operation: string, refId: number, body: YearBody): void {
  if (!body.clientUuid) return;
  run(
    "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
    [userId, body.deviceId ?? null, body.clientUuid, entity, operation, "applied", refId]
  );
}

/** POST — create a year (with optional terms[]) or run an action. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const body = (await req.json()) as YearBody;
  const SID = schoolIdOf(user);

  const action = body.action ?? "create";

  // ---------------- create year (+ optional terms[]) ----------------
  if (action === "create") {
    const name = String(body.name ?? "").trim();
    const start = String(body.start_date ?? "").trim();
    const end = String(body.end_date ?? "").trim();
    if (!name || !start || !end) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });

    const exists = get<{ id: number }>("SELECT id FROM academic_years WHERE name = ? AND school_id = ?", [name, SID]);
    if (exists) return fail("duplicate", 409, "year_name_exists");

    const id = tx(() => {
      run(
        "INSERT INTO academic_years (name, start_date, end_date, is_current, is_demo, school_id) VALUES (?,?,?,?,?,?)",
        [name, start, end, 0, user.is_demo ? 1 : 0, SID]
      );
      const yearId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
      for (const t of body.terms ?? []) {
        const tName = String(t.name ?? "").trim();
        if (!tName || !t.start_date || !t.end_date) continue;
        const tDup = get<{ id: number }>(
          "SELECT id FROM terms WHERE academic_year_id = ? AND name = ?",
          [yearId, tName]
        );
        if (!tDup) {
          run("INSERT INTO terms (academic_year_id, name, start_date, end_date, school_id) VALUES (?,?,?,?,?)", [
            yearId,
            tName,
            t.start_date,
            t.end_date,
            SID,
          ]);
        }
      }
      return yearId;
    });

    logSync(user.id, "academic_years", "create", id, body);
    auditLog(user.id, "create", "academic_year", id, { name, terms: (body.terms ?? []).length });
    return ok({ id }, 201);
  }

  // ---------------- set_current ----------------
  if (action === "set_current") {
    const yearId = Number(body.id) || 0;
    if (!yearId) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });
    const year = get<{ name: string }>("SELECT name FROM academic_years WHERE id = ? AND school_id = ?", [yearId, SID]);
    if (!year) return fail("not_found", 404);

    tx(() => {
      run("UPDATE academic_years SET is_current = 0 WHERE school_id = ?", [SID]);
      run("UPDATE academic_years SET is_current = 1 WHERE id = ? AND school_id = ?", [yearId, SID]);
      setSetting("current_academic_year_id", String(yearId), SID);
    });
    logSync(user.id, "academic_years", "update", yearId, body);
    auditLog(user.id, "update", "academic_year", yearId, { set_current: true, name: year.name });
    return ok({ id: yearId, current: true });
  }

  // ---------------- add_term ----------------
  if (action === "add_term") {
    const yearId = Number(body.academic_year_id) || 0;
    const name = String(body.name ?? "").trim();
    const start = String(body.start_date ?? "").trim();
    const end = String(body.end_date ?? "").trim();
    if (!yearId || !name || !start || !end) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });
    const year = get<{ id: number }>("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [yearId, SID]);
    if (!year) return fail("not_found", 404);
    const dup = get<{ id: number }>("SELECT id FROM terms WHERE academic_year_id = ? AND name = ?", [yearId, name]);
    if (dup) return fail("duplicate", 409, "term_name_exists");

    run("INSERT INTO terms (academic_year_id, name, start_date, end_date, school_id) VALUES (?,?,?,?,?)", [yearId, name, start, end, SID]);
    const termId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    logSync(user.id, "terms", "create", termId, body);
    auditLog(user.id, "create", "term", termId, { name, academic_year_id: yearId });
    return ok({ id: termId }, 201);
  }

  // ---------------- delete_term ----------------
  if (action === "delete_term") {
    const termId = Number(body.term_id) || 0;
    if (!termId) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });
    const term = get<{ name: string }>("SELECT name FROM terms WHERE id = ? AND school_id = ?", [termId, SID]);
    if (!term) return fail("not_found", 404);
    const used = get<{ n: number }>("SELECT COUNT(*) n FROM grades WHERE term_id = ?", [termId]);
    if ((used?.n ?? 0) > 0) return fail("in_use", 409, "term_in_use");

    run("DELETE FROM terms WHERE id = ? AND school_id = ?", [termId, SID]);
    logSync(user.id, "terms", "delete", termId, body);
    auditLog(user.id, "delete", "term", termId, { name: term.name });
    return ok({ id: termId });
  }

  // ---------------- add_level ----------------
  if (action === "add_level") {
    const name = String(body.name ?? "").trim();
    const order = Number(body.level_order) || 0;
    if (!name || !order) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });
    const dup = get<{ id: number }>("SELECT id FROM grade_levels WHERE name = ? AND school_id = ?", [name, SID]);
    if (dup) return fail("duplicate", 409, "level_name_exists");

    run("INSERT INTO grade_levels (name, level_order, is_demo, school_id) VALUES (?,?,?,?)", [name, order, user.is_demo ? 1 : 0, SID]);
    const levelId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    logSync(user.id, "grade_levels", "create", levelId, body);
    auditLog(user.id, "create", "grade_level", levelId, { name, level_order: order });
    return ok({ id: levelId }, 201);
  }

  // ---------------- delete_level ----------------
  if (action === "delete_level") {
    const levelId = Number(body.level_id) || 0;
    if (!levelId) return fail("bad_request", 400, "missing_fields");
    if (dupCheck(body.clientUuid)) return ok({ duplicate: true });
    const level = get<{ name: string }>("SELECT name FROM grade_levels WHERE id = ? AND school_id = ?", [levelId, SID]);
    if (!level) return fail("not_found", 404);
    const used = get<{ n: number }>(
      `SELECT
         (SELECT COUNT(*) FROM classes c WHERE c.grade_level_id = ?)
         + (SELECT COUNT(*) FROM students s WHERE s.grade_level_id = ?) n`,
      [levelId, levelId]
    );
    if ((used?.n ?? 0) > 0) return fail("in_use", 409, "level_in_use");

    run("DELETE FROM grade_levels WHERE id = ? AND school_id = ?", [levelId, SID]);
    logSync(user.id, "grade_levels", "delete", levelId, body);
    auditLog(user.id, "delete", "grade_level", levelId, { name: level.name });
    return ok({ id: levelId });
  }

  return fail("bad_request", 400, "unknown_action");
}

/** PATCH — update a year (name, dates). */
export async function PATCH(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const body = (await req.json()) as YearBody;

  const yearId = Number(body.id) || 0;
  if (!yearId) return fail("bad_request", 400, "missing_fields");
  const SID = schoolIdOf(user);
  const current = get<{ name: string; start_date: string; end_date: string }>(
    "SELECT name, start_date, end_date FROM academic_years WHERE id = ? AND school_id = ?",
    [yearId, SID]
  );
  if (!current) return fail("not_found", 404);
  if (dupCheck(body.clientUuid)) return ok({ duplicate: true });

  const name = body.name !== undefined ? String(body.name).trim() : current.name;
  const start = body.start_date !== undefined ? String(body.start_date).trim() : current.start_date;
  const end = body.end_date !== undefined ? String(body.end_date).trim() : current.end_date;
  if (!name || !start || !end) return fail("bad_request", 400, "missing_fields");
  const dup = get<{ id: number }>(
    "SELECT id FROM academic_years WHERE name = ? AND id != ? AND school_id = ?",
    [name, yearId, SID]
  );
  if (dup) return fail("duplicate", 409, "year_name_exists");

  run("UPDATE academic_years SET name = ?, start_date = ?, end_date = ? WHERE id = ? AND school_id = ?", [name, start, end, yearId, SID]);
  logSync(user.id, "academic_years", "update", yearId, body);
  auditLog(user.id, "update", "academic_year", yearId, { name });
  return ok({ id: yearId });
}
