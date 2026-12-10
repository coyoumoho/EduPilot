import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const TYPES = ["registration", "tuition", "transport", "canteen", "supplies", "other"] as const;
type FeeType = (typeof TYPES)[number];

/** GET /api/fee-structures?active=1|0|all&year_id=&type=&q= — list fee structures. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "fees.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user); // tenant: session school — never client-supplied

  const p = req.nextUrl.searchParams;
  const active = p.get("active") ?? "all"; // "1" active only, "0" archived, otherwise all
  const yearId = Number(p.get("year_id")) || null;
  const type = p.get("type") ?? "";
  const q = (p.get("q") ?? "").trim();

  // tenant: fee structures of the session school only
  const where: string[] = ["fs.school_id = ?"];
  const params: unknown[] = [SID];
  if (active === "1" || active === "0") {
    where.push("fs.active = ?");
    params.push(Number(active));
  }
  if (yearId) {
    where.push("fs.academic_year_id = ?");
    params.push(yearId);
  }
  if (type && TYPES.includes(type as FeeType)) {
    where.push("fs.type = ?");
    params.push(type);
  }
  if (q) {
    where.push("fs.name LIKE ?");
    params.push(`%${q}%`);
  }

  const rows = all<Record<string, unknown>>(
    `SELECT fs.*, y.name year_name, gl.name level_name
     FROM fee_structures fs
     LEFT JOIN academic_years y ON y.id = fs.academic_year_id
     LEFT JOIN grade_levels gl ON gl.id = fs.grade_level_id
     WHERE ${where.join(" AND ")}
     ORDER BY fs.active DESC, fs.academic_year_id DESC, fs.type, fs.name`,
    params
  );
  return ok({ rows });
}

interface FeeInput {
  name: string;
  type: FeeType;
  amount: number;
  academic_year_id?: number;
  grade_level_id?: number | null;
  recurring?: boolean;
  active?: boolean;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/fee-structures — create (perm fees.manage, offline idempotent). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "fees.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as FeeInput;

  const name = String(body.name ?? "").trim();
  const type = String(body.type ?? "");
  const amount = Number(body.amount);
  const requestedYear = Number(body.academic_year_id) || null;
  const yearId = requestedYear ?? currentAcademicYearId(SID);

  if (!name || !TYPES.includes(type as FeeType)) return fail("bad_request", 400, "missing_fields");
  if (!Number.isFinite(amount) || amount <= 0) return fail("bad_request", 400, "invalid_amount");
  if (!yearId) return fail("bad_request", 400, "missing_year");
  // tenant: a client-chosen year must belong to the session school
  if (requestedYear && !get("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [requestedYear, SID])) {
    return fail("not_found", 404, "year_not_found");
  }

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const levelId = Number(body.grade_level_id) || null;
  // tenant: the grade level (when given) must belong to the session school
  if (levelId && !get("SELECT id FROM grade_levels WHERE id = ? AND school_id = ?", [levelId, SID])) {
    return fail("not_found", 404, "grade_level_not_found");
  }
  const recurring = body.recurring ? 1 : 0;
  const isActive = body.active === false ? 0 : 1;

  const res = run(
    `INSERT INTO fee_structures (name, type, amount, academic_year_id, grade_level_id, recurring, active, is_demo, school_id)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [name, type, amount, yearId, levelId, recurring, isActive, user.is_demo ? 1 : 0, SID]
  );
  const id = Number(res.lastInsertRowid);

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "fee_structures", "create", "applied", id]);
  }
  auditLog(user.id, "create", "fee_structure", id, { name, type, amount, recurring });
  return ok({ id }, 201);
}
