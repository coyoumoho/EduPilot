import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/** GET /api/subjects — list with usage counts (guards deletion in the UI). */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const rows = all<Record<string, unknown>>(
    `SELECT sub.id, sub.code, sub.name_en, sub.name_fr, sub.name_ar, sub.coefficient,
       (SELECT COUNT(*) FROM grades g WHERE g.subject_id = sub.id) grades_count,
       (SELECT COUNT(*) FROM assignments a WHERE a.subject_id = sub.id) assignments_count,
       (SELECT COUNT(*) FROM teacher_assignments ta WHERE ta.subject_id = sub.id) ta_count,
       (SELECT COUNT(*) FROM timetable_sessions ts WHERE ts.subject_id = sub.id) tt_count
     FROM subjects sub
     WHERE sub.school_id = ?
     ORDER BY sub.name_en`,
    [SID]
  );
  return ok({ rows });
}

interface SubjectInput {
  code?: string;
  name_en?: string;
  name_fr?: string;
  name_ar?: string;
  coefficient?: number;
  clientUuid?: string;
  deviceId?: string;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "academics.manage");
  if (denied) return denied;
  const body = (await req.json()) as SubjectInput;
  const SID = schoolIdOf(user);

  const code = String(body.code ?? "").trim();
  const nameEn = String(body.name_en ?? "").trim();
  const nameFr = String(body.name_fr ?? "").trim();
  const nameAr = String(body.name_ar ?? "").trim();
  const coefficient = Number(body.coefficient);
  if (!code || !nameEn || !nameFr || !nameAr) return fail("bad_request", 400, "missing_fields");
  if (!Number.isFinite(coefficient) || coefficient <= 0) return fail("bad_request", 400, "invalid_coefficient");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const exists = get<{ id: number }>("SELECT id FROM subjects WHERE code = ? AND school_id = ?", [code, SID]);
  if (exists) return fail("duplicate", 409, "subject_code_exists");

  const id = tx(() => {
    run(
      "INSERT INTO subjects (code, name_en, name_fr, name_ar, coefficient, is_demo, school_id) VALUES (?,?,?,?,?,?,?)",
      [code, nameEn, nameFr, nameAr, coefficient, user.is_demo ? 1 : 0, SID]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "subjects", "create", "applied", id]
    );
  }
  auditLog(user.id, "create", "subject", id, { code, name_en: nameEn });
  return ok({ id }, 201);
}
