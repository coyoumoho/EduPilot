import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

const AUDIENCES = ["all", "parents", "teachers", "staff", "class"] as const;

type Ctx = { params: Promise<{ id: string }> };

async function idFrom(ctx: Ctx): Promise<number> {
  const { id } = await ctx.params;
  return Number(id) || 0;
}

interface AnnouncementPatch {
  title?: string;
  body?: string;
  audience?: (typeof AUDIENCES)[number];
  class_id?: number | null;
  priority?: "normal" | "urgent";
  publish_date?: string;
  expiry_date?: string | null;
  clientUuid?: string;
  deviceId?: string;
  baseUpdatedAt?: string;
}

/** PATCH /api/announcements/[id] — update, restricted to the author or a super_admin. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "announcements.write");
  if (denied) return denied;

  const id = await idFrom(ctx);
  const body = (await req.json()) as AnnouncementPatch;
  const SID = schoolIdOf(user);
  const current = get<{ author_id: number | null; title: string; publish_date: string; expiry_date: string | null; updated_at: string; school_id: number }>(
    "SELECT author_id, title, publish_date, expiry_date, updated_at, school_id FROM announcements WHERE id = ? AND school_id = ?",
    [id, SID]
  );
  if (!current) return fail("not_found", 404);

  // only the author or a super administrator may edit
  if (user.role !== "super_admin" && current.author_id !== user.id) return fail("forbidden", 403);

  // conflict detection for offline edits
  if (body.baseUpdatedAt && current.updated_at > String(body.baseUpdatedAt)) {
    return NextResponse.json({ ok: false, code: "conflict", serverVersion: current.updated_at }, { status: 409 });
  }
  // offline idempotency
  if (body.clientUuid) {
    const dup = get<{ id: number }>("SELECT result_ref_id id FROM sync_log WHERE client_uuid = ?", [body.clientUuid]);
    if (dup) return ok({ duplicate: true });
  }

  if (body.audience !== undefined && !(AUDIENCES as readonly string[]).includes(body.audience)) {
    return fail("bad_request", 400, "bad_audience");
  }
  if (body.priority !== undefined && body.priority !== "normal" && body.priority !== "urgent") {
    return fail("bad_request", 400, "bad_priority");
  }
  const audience = body.audience ?? null;
  if (audience === "class") {
    const classId = Number(body.class_id) || 0;
    if (!classId) return fail("bad_request", 400, "class_required");
    const cls = get("SELECT id FROM classes WHERE id = ? AND school_id = ?", [classId, SID]);
    if (!cls) return fail("not_found", 404, "class_not_found");
  }
  const publishDate = body.publish_date ? String(body.publish_date).slice(0, 10) : null;
  const expiryDate = body.expiry_date !== undefined ? (body.expiry_date ? String(body.expiry_date).slice(0, 10) : null) : undefined;
  const effectivePublish = publishDate ?? current.publish_date;
  const effectiveExpiry = expiryDate === undefined ? current.expiry_date : expiryDate;
  if (effectiveExpiry && effectivePublish && effectiveExpiry < effectivePublish) {
    return fail("bad_request", 400, "bad_expiry");
  }

  const sets: string[] = [];
  const values: unknown[] = [];
  const fields: [string, unknown | undefined][] = [
    ["title", body.title?.trim() || undefined],
    ["body", body.body?.trim() || undefined],
    ["audience", audience ?? undefined],
    ["class_id", audience ? (audience === "class" ? Number(body.class_id) || null : null) : undefined],
    ["priority", body.priority ?? undefined],
    ["publish_date", publishDate ?? undefined],
    ["expiry_date", expiryDate],
  ];
  for (const [field, value] of fields) {
    if (value !== undefined) {
      sets.push(`${field} = ?`);
      values.push(value);
    }
  }
  if (!sets.length) return fail("bad_request", 400, "nothing_to_update");

  run(`UPDATE announcements SET ${sets.join(", ")} WHERE id = ? AND school_id = ?`, [...values, id, SID]);
  if (body.clientUuid) {
    run("INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, status, result_ref_id, school_id) VALUES (?,?,?,?,?,?,?,?)",
      [user.id, body.deviceId ?? null, body.clientUuid, "announcements", "update", "applied", id, SID]);
  }
  auditLog(user.id, "update", "announcement", id, { fields: sets.map((s) => s.split("=")[0].trim()) });
  return ok({ id });
}

/** DELETE /api/announcements/[id] — hard delete allowed for admins (not financial data):
 *  removes the row and the notifications that were fanned out for it. */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "announcements.write");
  if (denied) return denied;

  const id = await idFrom(ctx);
  const SID = schoolIdOf(user);
  const current = get<{ title: string }>("SELECT title FROM announcements WHERE id = ? AND school_id = ?", [id, SID]);
  if (!current) return fail("not_found", 404);

  run("DELETE FROM announcements WHERE id = ? AND school_id = ?", [id, SID]);
  // notifications carry no announcement_id — type + title identify the fan-out rows
  run("DELETE FROM notifications WHERE type = 'announcement' AND title = ? AND school_id = ?", [current.title, SID]);
  auditLog(user.id, "delete", "announcement", id, { title: current.title });
  return ok({ id });
}
