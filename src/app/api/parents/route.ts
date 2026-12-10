import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard, parseIntDef } from "@/lib/permissions";
import { all, get, run, tx } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const BASE_QUERY = `
  SELECT p.id, p.code, p.first_name, p.last_name, p.name_ar, p.relationship, p.phone, p.phone_2,
    p.email, p.address, p.occupation, p.national_id, p.archived, p.updated_at,
    (SELECT COUNT(*) FROM student_parent_links spl WHERE spl.parent_id = p.id AND spl.school_id = p.school_id) children_count
  FROM parents p`;

/** GET /api/parents?q=&class_id=&page=&page_size=&format=csv — perm parents.read */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.read");
  if (denied) return denied;
  const SID = schoolIdOf(user);

  const p = req.nextUrl.searchParams;
  const q = (p.get("q") ?? "").trim();
  const classId = Number(p.get("class_id")) || null;
  const format = p.get("format");

  const where: string[] = ["p.archived = 0", "p.school_id = ?"];
  const params: unknown[] = [SID];
  if (q) {
    where.push("(p.first_name LIKE ? OR p.last_name LIKE ? OR p.name_ar LIKE ? OR p.phone LIKE ? OR p.phone_2 LIKE ? OR p.code LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `${q}%`);
  }
  if (classId) {
    where.push("p.id IN (SELECT spl.parent_id FROM student_parent_links spl JOIN students s ON s.id = spl.student_id WHERE s.class_id = ? AND s.school_id = ?)");
    params.push(classId, SID);
  }

  const sql = `${BASE_QUERY} WHERE ${where.join(" AND ")} ORDER BY p.last_name, p.first_name`;

  if (format === "csv") {
    const rows = all<Record<string, unknown>>(sql, params);
    const header = ["code", "first_name", "last_name", "name_ar", "relationship", "phone", "phone_2", "email", "address", "occupation", "children_count"];
    const csv =
      "\uFEFF" +
      [header.join(","), ...rows.map((r) =>
        header.map((h) => `"${String(r[h as keyof typeof r] ?? "").replace(/"/g, '""')}"`).join(",")
      )].join("\n");
    return new NextResponse(csv, {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="parents.csv"` },
    });
  }

  const page = parseIntDef(p.get("page"), 1);
  const pageSize = Math.min(100, parseIntDef(p.get("page_size"), 20));
  const total = (get<{ n: number }>(`SELECT COUNT(*) n FROM parents p WHERE ${where.join(" AND ")}`, params)?.n ?? 0) as number;
  const rows = all<Record<string, unknown>>(`${sql} LIMIT ? OFFSET ?`, [...params, pageSize, (page - 1) * pageSize]);

  // children of the returned parents in one query (avoids N+1): id, name, class badge
  const ids = rows.map((r) => Number(r.id));
  const children = ids.length
    ? all<{ parent_id: number; student_id: number; name: string; class_name: string | null }>(
        `SELECT spl.parent_id, s.id student_id, s.first_name || ' ' || s.last_name name, c.name class_name
         FROM student_parent_links spl
         JOIN students s ON s.id = spl.student_id
         LEFT JOIN classes c ON c.id = s.class_id
         WHERE spl.parent_id IN (${ids.join(",")}) AND s.school_id = ?
         ORDER BY spl.is_primary DESC, s.first_name`,
        [SID]
      )
    : [];
  for (const r of rows) {
    (r as Record<string, unknown>).children = children.filter((c) => c.parent_id === Number(r.id));
  }

  return ok({ rows, total, page, pages: Math.max(1, Math.ceil(total / pageSize)) });
}

interface ParentInput {
  first_name: string;
  last_name: string;
  name_ar?: string;
  relationship: "father" | "mother" | "guardian";
  phone?: string;
  phone_2?: string;
  email?: string;
  address?: string;
  occupation?: string;
  national_id?: string;
  clientUuid?: string;
  deviceId?: string;
}

/** POST /api/parents — create; perm parents.write; idempotent via clientUuid. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "parents.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as ParentInput;

  if (!body.first_name?.trim() || !body.last_name?.trim()) {
    return fail("bad_request", 400, "missing_fields");
  }
  const relationship = body.relationship ?? "father";
  if (!["father", "mother", "guardian"].includes(relationship)) return fail("bad_request", 400, "invalid_relationship");
  const code = nextNumber("parent", "P-");

  // idempotency (offline replay)
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  const id = tx(() => {
    run(
      `INSERT INTO parents (code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address, occupation, national_id, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        code, body.first_name.trim(), body.last_name.trim(), body.name_ar ?? null, relationship,
        body.phone ?? null, body.phone_2 ?? null, body.email ?? null, body.address ?? null,
        body.occupation ?? null, body.national_id ?? null, user.is_demo ? 1 : 0, SID,
      ]
    );
    return Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
  });

  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id) VALUES (?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "parents", "create", "applied", id]);
  }
  auditLog(user.id, "create", "parent", id, { code });
  return ok({ id, code }, 201);
}
