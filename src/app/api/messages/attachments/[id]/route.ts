import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get } from "@/lib/db";
import { getConversationForUser } from "@/lib/messaging";
import { schoolIdOf } from "@/lib/licenses";

type Ctx = { params: Promise<{ id: string }> };

/**
 * GET /api/messages/attachments/[id] — download a message attachment.
 * Permission-checked: only the conversation participants (staff teaching the
 * student's class / administration, or the linked parent) may fetch it.
 */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const { id } = await ctx.params;
  const SID = schoolIdOf(user);
  const att = get<{ id: number; message_id: number; name: string; mime: string; size: number; data: string }>(
    "SELECT id, message_id, name, mime, size, data FROM message_attachments WHERE id = ?",
    [Number(id) || 0]
  );
  if (!att) return fail("not_found", 404);

  const msg = get<{ conversation_id: number; school_id: number }>(
    "SELECT conversation_id, school_id FROM parent_messages WHERE id = ?",
    [att.message_id]
  );
  // tenant check: the owning message must belong to the caller's school
  if (!msg || msg.school_id !== SID) return fail("not_found", 404);

  const conv = getConversationForUser(user, msg.conversation_id);
  if (!conv) return fail("forbidden", 403);

  const buf = Buffer.from(att.data, "base64");
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": att.mime || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${att.name.replace(/[^\w.\-() ]/g, "_")}"`,
      "Content-Length": String(buf.length),
    },
  });
}
