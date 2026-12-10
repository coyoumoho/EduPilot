import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run, tx, all } from "@/lib/db";
import { logRelation } from "@/lib/accounts";
import { schoolIdOf } from "@/lib/licenses";

/**
 * Parent-student relationship management (Phase 3).
 * All validations are server-side: a guardian can only ever be linked to
 * students of the same school, and every change is recorded in
 * relationship_history (special custody notes supported).
 */

/** GET /api/accounts/relations?parent_id= — children linked to a guardian. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.read");
  if (denied) return denied;

  const parentId = Number(req.nextUrl.searchParams.get("parent_id")) || 0;
  if (!parentId) return fail("bad_request", 400, "missing_parent");
  const parent = get<{ id: number; school_id: number }>("SELECT id, school_id FROM parents WHERE id = ?", [parentId]);
  if (!parent) return fail("not_found", 404, "parent_not_found");

  const rows = all(
    `SELECT s.id, s.student_no, s.first_name, s.last_name, s.class_id, l.is_primary,
       l.financial_responsibility, c.name class_name
     FROM student_parent_links l
     JOIN students s ON s.id = l.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE l.parent_id = ? ORDER BY s.last_name, s.first_name`,
    [parentId]
  );
  const history = all(
    `SELECT h.id, h.action, h.details, h.created_at, h.student_id, h.parent_id
     FROM relationship_history h WHERE h.parent_id = ? ORDER BY h.id DESC LIMIT 50`,
    [parentId]
  );
  return ok({ rows, total: rows.length, history });
}

interface RelationsInput {
  parent_id: number;
  student_ids?: number[];
  unlink_student_ids?: number[];
  custody_note?: string;
  primary_student_id?: number;
  clientUuid?: string;
}

/** POST /api/accounts/relations — link / unlink guardians (parents.write). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.write");
  if (denied) return denied;

  const body = (await req.json()) as RelationsInput;
  const parentId = Number(body.parent_id) || 0;
  const parent = get<{ id: number; school_id: number; first_name: string; last_name: string }>(
    "SELECT id, school_id, first_name, last_name FROM parents WHERE id = ?", [parentId]
  );
  if (!parent) return fail("not_found", 404, "parent_not_found");
  const schoolId = parent.school_id ?? 1;

  if (body.clientUuid) {
    const dup = get<{ result_ref_id: number }>("SELECT result_ref_id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const linked: number[] = [];
  const unlinked: number[] = [];

  tx(() => {
    // link new students (validated same-school)
    for (const sidRaw of body.student_ids ?? []) {
      const sid = Number(sidRaw);
      const s = get<{ id: number; student_no: string }>(
        "SELECT id, student_no FROM students WHERE id = ? AND school_id = ? AND status != 'archived'",
        [sid, schoolId]
      );
      if (!s) continue; // silently skip foreign students — never cross schools
      const existing = get<{ count: number }>("SELECT COUNT(*) count FROM student_parent_links WHERE student_id = ?", [sid]);
      run(
        "INSERT OR IGNORE INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo, school_id) VALUES (?,?,?,?,?,?)",
        [sid, parentId, (existing?.count ?? 0) === 0 ? 1 : 0, 1, user.is_demo ? 1 : 0, schoolId]
      );
      logRelation(sid, parentId, "link", user.id, { custody_note: body.custody_note ?? null, via: "relations_api" });
      linked.push(sid);
    }

    // unlink students
    for (const sidRaw of body.unlink_student_ids ?? []) {
      const sid = Number(sidRaw);
      run("DELETE FROM student_parent_links WHERE parent_id = ? AND student_id = ?", [parentId, sid]);
      logRelation(sid, parentId, "unlink", user.id, { via: "relations_api" });
      unlinked.push(sid);
    }

    // set the primary guardian for a student
    if (body.primary_student_id) {
      const sid = Number(body.primary_student_id);
      const row = get<{ parent_id: number }>("SELECT parent_id FROM student_parent_links WHERE student_id = ? AND parent_id = ?", [sid, parentId]);
      if (row) {
        run("UPDATE student_parent_links SET is_primary = 0 WHERE student_id = ?", [sid]);
        run("UPDATE student_parent_links SET is_primary = 1 WHERE student_id = ? AND parent_id = ?", [sid, parentId]);
        logRelation(sid, parentId, "update", user.id, { change: "primary_guardian" });
      }
    }
  });

  auditLog(user.id, "update", "parent", parentId, { linked, unlinked, custody_note: body.custody_note ?? null });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?)",
      [user.id, body.clientUuid, "relations", "update", "applied", parentId]);
  }

  return ok({ linked, unlinked });
}
