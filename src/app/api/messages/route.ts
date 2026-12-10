import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { getConversationForUser, listMessages, markRecipientSeen, sendMessage, MAX_ATTACHMENT_BYTES } from "@/lib/messaging";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/messages?conversation_id=&q= — messages of one conversation
 * (oldest first, with attachment metadata and delivery/read state).
 * Fetching as the RECIPIENT marks the other side's messages delivered+read
 * (server-confirmed receipts only). Access is checked per conversation.
 *
 * POST /api/messages — { conversation_id, body, attachment?: {name,mime,size,data} }.
 * Sends as staff (admin/teacher of the student's class) or as parent (own
 * child only). Idempotent on clientUuid — an offline queued message replays
 * exactly once. A pending offline draft stays "pending" in the UI until the
 * server confirms; delivery/read state only ever comes from the server.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const p = req.nextUrl.searchParams;
  const conversationId = Number(p.get("conversation_id")) || 0;
  if (!conversationId) return fail("bad_request", 400, "missing_conversation");

  const conv = getConversationForUser(user, conversationId);
  if (!conv) return fail("forbidden", 403);

  const viewerType: "staff" | "parent" = user.role === "parent" ? "parent" : "staff";
  markRecipientSeen(conversationId, viewerType);

  let messages = listMessages(conversationId);
  const q = (p.get("q") ?? "").trim();
  if (q) messages = messages.filter((m) => m.body.toLowerCase().includes(q.toLowerCase()));

  return ok({ conversation: conv, messages, viewerType });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const body = (await req.json().catch(() => null)) as
    | {
        conversation_id?: number;
        body?: string;
        clientUuid?: string;
        deviceId?: string;
        attachment?: { name?: string; mime?: string; size?: number; data?: string } | null;
      }
    | null;
  const conversationId = Number(body?.conversation_id) || 0;
  const text = String(body?.body ?? "");
  if (!conversationId) return fail("bad_request", 400, "missing_conversation");
  if (!text.trim() && !body?.attachment?.data) return fail("bad_request", 400, "empty_message");

  const conv = getConversationForUser(user, conversationId);
  if (!conv) return fail("forbidden", 403);

  const senderType: "staff" | "parent" = user.role === "parent" ? "parent" : "staff";
  if (senderType === "parent" && user.parent_id !== conv.parent_id) return fail("forbidden", 403);

  let attachment: { name: string; mime: string; size: number; data: string } | null = null;
  if (body?.attachment?.data) {
    const size = Number(body.attachment.size ?? 0);
    if (size > MAX_ATTACHMENT_BYTES) return fail("attachment_too_large", 413, `max ${MAX_ATTACHMENT_BYTES} bytes`);
    attachment = {
      name: String(body.attachment.name ?? "file").slice(0, 120),
      mime: String(body.attachment.mime ?? "application/octet-stream").slice(0, 80),
      size,
      data: String(body.attachment.data),
    };
  }

  const result = sendMessage({
    conversationId,
    senderType,
    senderUserId: user.id,
    body: text,
    clientUuid: body?.clientUuid ?? null,
    isDemo: user.is_demo ? 1 : 0,
    schoolId: schoolIdOf(user),
    attachment,
  });
  if ("error" in result) return fail(result.error, 400);
  return ok({ id: result.id, duplicate: result.duplicate, message: result.message });
}
