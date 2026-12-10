import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard, parseIntDef, parentStudentIds, teacherClassIds } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";

const AUDIENCES = ["all", "parents", "teachers", "staff", "class"] as const;
type Audience = (typeof AUDIENCES)[number];

interface AnnouncementInput {
  title: string;
  body: string;
  audience: Audience;
  class_id?: number;
  priority?: "normal" | "urgent";
  publish_date: string;
  expiry_date?: string;
  clientUuid?: string;
  deviceId?: string;
}

/**
 * GET /api/announcements?page=&limit=&audience=&all=1
 * Role-filtered feed:
 *  - admins/super_admins see everything (?all=1 also skips the date window);
 *  - teachers see 'all', 'teachers' and class-targeted announcements of THEIR classes;
 *  - parents see 'all', 'parents' and class-targeted announcements of their children's classes.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const p = req.nextUrl.searchParams;
  const SID = schoolIdOf(user);
  const page = parseIntDef(p.get("page"), 1);
  const limit = Math.min(100, parseIntDef(p.get("limit"), 20));
  const audience = p.get("audience") ?? "";
  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const showAll = p.get("all") === "1" && isAdmin;
  const today = schoolToday(SID);

  const where: string[] = ["a.school_id = ?"];
  const params: unknown[] = [SID];

  // expiry window: published and not expired (admins may bypass with ?all=1)
  if (!showAll) {
    where.push("a.publish_date <= ? AND (a.expiry_date IS NULL OR a.expiry_date >= ?)");
    params.push(today, today);
  }
  if ((AUDIENCES as readonly string[]).includes(audience)) {
    where.push("a.audience = ?");
    params.push(audience);
  }

  if (!isAdmin) {
    if (user.role === "teacher") {
      const classIds = teacherClassIds(user); // [-1] when unassigned
      where.push(`(a.audience IN ('all','teachers') OR (a.audience = 'class' AND a.class_id IN (${classIds.join(",")})))`);
    } else if (user.role === "parent") {
      const childIds = parentStudentIds(user); // [-1] when no children
      const classIds = all<{ class_id: number }>(
        `SELECT DISTINCT s.class_id FROM students s WHERE s.id IN (${childIds.join(",")}) AND s.class_id IS NOT NULL AND s.school_id = ?`,
        [SID]
      ).map((r) => r.class_id);
      const classList = classIds.length ? classIds.join(",") : "-1";
      where.push(`(a.audience IN ('all','parents') OR (a.audience = 'class' AND a.class_id IN (${classList})))`);
    } else {
      return fail("forbidden", 403);
    }
  }

  const sql = `
    SELECT a.id, a.title, a.body, a.audience, a.class_id, c.name class_name, a.priority,
      a.author_id, u.full_name author_name, a.publish_date, a.expiry_date, a.updated_at,
      (a.expiry_date IS NOT NULL AND a.expiry_date < ?) expired
    FROM announcements a
    LEFT JOIN classes c ON c.id = a.class_id
    LEFT JOIN users u ON u.id = a.author_id
    WHERE ${where.join(" AND ")}
    ORDER BY a.publish_date DESC, a.id DESC`;

  const total = (get<{ n: number }>(
    `SELECT COUNT(*) n FROM announcements a LEFT JOIN classes c ON c.id = a.class_id WHERE ${where.join(" AND ")}`,
    params
  )?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [today, ...params, limit, (page - 1) * limit]);
  return ok({ rows, total, page, pages: Math.ceil(total / limit) || 1 });
}

/** Deliver one notification row per matching user. Link points parents to the
 *  parent portal and everyone else to the admin announcements page. */
function notifyAudience(announcement: { id: number; title: string; body: string }, audience: Audience, classId: number | null, schoolId: number): void {
  const parentLink = "/parent/announcements";
  const adminLink = "/admin/announcements";

  if (audience === "all") {
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, ?, ?, 'announcement', CASE WHEN u.role = 'parent' THEN '${parentLink}' ELSE '${adminLink}' END, ?
       FROM users u WHERE u.active = 1 AND u.school_id = ?`,
      [announcement.title, announcement.body, schoolId, schoolId]
    );
  } else if (audience === "parents") {
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, ?, ?, 'announcement', '${parentLink}', ? FROM users u WHERE u.active = 1 AND u.role = 'parent' AND u.school_id = ?`,
      [announcement.title, announcement.body, schoolId, schoolId]
    );
  } else if (audience === "teachers") {
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, ?, ?, 'announcement', '${adminLink}', ? FROM users u WHERE u.active = 1 AND u.role = 'teacher' AND u.school_id = ?`,
      [announcement.title, announcement.body, schoolId, schoolId]
    );
  } else if (audience === "staff") {
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, ?, ?, 'announcement', '${adminLink}', ? FROM users u WHERE u.active = 1 AND u.role IN ('admin','super_admin') AND u.school_id = ?`,
      [announcement.title, announcement.body, schoolId, schoolId]
    );
  } else if (audience === "class" && classId) {
    // parents of the students in that class…
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT DISTINCT u.id, ?, ?, 'announcement', '${parentLink}', ?
       FROM users u
       WHERE u.active = 1 AND u.role = 'parent' AND u.school_id = ?
         AND u.parent_id IN (SELECT parent_id FROM student_parent_links WHERE student_id IN (SELECT id FROM students WHERE class_id = ? AND school_id = ?))`,
      [announcement.title, announcement.body, schoolId, schoolId, classId, schoolId]
    );
    // …plus the teachers assigned to that class
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT DISTINCT u.id, ?, ?, 'announcement', '${adminLink}', ?
       FROM users u
       WHERE u.active = 1 AND u.role = 'teacher' AND u.school_id = ?
         AND u.teacher_id IN (SELECT teacher_id FROM teacher_assignments WHERE class_id = ? AND school_id = ?)`,
      [announcement.title, announcement.body, schoolId, schoolId, classId, schoolId]
    );
  }
}

/** POST /api/announcements — create + fan-out notifications (perm announcements.write). */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "announcements.write");
  if (denied) return denied;

  const body = (await req.json()) as AnnouncementInput;
  const SID = schoolIdOf(user);
  const title = (body.title ?? "").trim();
  const text = (body.body ?? "").trim();
  const audience = body.audience;
  const priority = body.priority === "urgent" ? "urgent" : "normal";
  const publishDate = (body.publish_date ?? "").slice(0, 10);
  const expiryDate = body.expiry_date ? String(body.expiry_date).slice(0, 10) : null;

  if (!title || !text || !audience || !publishDate) return fail("bad_request", 400, "missing_fields");
  if (!(AUDIENCES as readonly string[]).includes(audience)) return fail("bad_request", 400, "bad_audience");
  const classId = Number(body.class_id) || null;
  if (audience === "class") {
    if (!classId) return fail("bad_request", 400, "class_required");
    const cls = get("SELECT id FROM classes WHERE id = ? AND school_id = ?", [classId, SID]);
    if (!cls) return fail("not_found", 404, "class_not_found");
  }
  if (expiryDate && expiryDate < publishDate) return fail("bad_request", 400, "bad_expiry");

  // offline idempotency — replayed creates return duplicate:true
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const id = tx(() => {
    run(
      `INSERT INTO announcements (title, body, audience, class_id, priority, author_id, publish_date, expiry_date, client_uuid, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [title, text, audience, audience === "class" ? classId : null, priority, user.id, publishDate, expiryDate, body.clientUuid ?? null, user.is_demo ? 1 : 0, SID]
    );
    const newId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
    notifyAudience({ id: newId, title, body: text }, audience, classId, SID);
    return newId;
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id, school_id) VALUES (?,?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "announcements", "create", "applied", id, SID]);
  }
  auditLog(user.id, "create", "announcement", id, { title, audience, priority });
  return ok({ id }, 201);
}
