import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/** GET /api/audit?user_id=&action=&entity=&page=&page_size= — audit trail. Perm audit.view.
 *  School admins see ONLY their school's rows; super_admin keeps the full
 *  platform-wide security view. */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "audit.view");
  if (denied) return denied;

  const SID = schoolIdOf(user);
  const p = req.nextUrl.searchParams;
  const userId = Number(p.get("user_id")) || null;
  const action = (p.get("action") ?? "").trim();
  const entity = (p.get("entity") ?? "").trim();
  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(100, parseIntDef(p.get("page_size"), 20));

  const where: string[] = ["1=1"];
  const params: unknown[] = [];
  // tenant scoping: school admins are limited to their own school's audit rows
  if (user.role !== "super_admin") {
    where.push("l.school_id = ?");
    params.push(SID);
  }
  if (userId) {
    where.push("l.user_id = ?");
    params.push(userId);
  }
  if (action) {
    where.push("l.action LIKE ?");
    params.push(`%${action}%`);
  }
  if (entity) {
    where.push("l.entity LIKE ?");
    params.push(`%${entity}%`);
  }

  const sql = `
    SELECT l.id, l.user_id, l.action, l.entity, l.entity_id, l.details, l.ip, l.created_at,
      u.username, u.full_name, u.role
    FROM audit_logs l
    LEFT JOIN users u ON u.id = l.user_id
    WHERE ${where.join(" AND ")}`;

  const total = (get<{ n: number }>(`SELECT COUNT(*) n FROM audit_logs l WHERE ${where.join(" AND ")}`, params)?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} ORDER BY l.id DESC LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);
  return ok({ rows, total, page, pages: Math.max(1, Math.ceil(total / pageSize)) });
}
