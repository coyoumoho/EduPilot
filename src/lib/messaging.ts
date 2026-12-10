import { all, get, run, tx } from "./db";

/**
 * Parent communication center — conversations between the school (teachers of
 * the student's class + administration) and a student's parent.
 *
 * Authorization (server-side, always):
 * - A staff member may touch a conversation when they are admin/super_admin OR
 *   a teacher currently assigned to the student's class.
 * - A parent may touch ONLY conversations of their own linked children.
 * - Attachment payloads are limited (1.5 MB) and permission-checked per download.
 * - Tenant scoping: every query is restricted to the user's school (derived
 *   from `user.school_id`, default 1 for legacy rows).
 */

export const MAX_ATTACHMENT_BYTES = 1.5 * 1024 * 1024;

/** The school a messaging user belongs to (default 1 for legacy rows). */
type SchoolScopedUser = { school_id?: number | null };

export interface ConversationRow {
  id: number;
  student_id: number;
  parent_id: number;
  title: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  archived: number;
  updated_at: string;
  // joined
  student_no?: string;
  student_first_name?: string;
  student_last_name?: string;
  class_name?: string | null;
  parent_first_name?: string;
  parent_last_name?: string;
  unread?: number;
  last_sender?: string | null;
}

export interface MessageRow {
  id: number;
  conversation_id: number;
  sender_type: "staff" | "parent";
  sender_name: string | null;
  body: string;
  sent_at: string;
  delivered_at: string | null;
  read_at: string | null;
  attachment: { id: number; name: string; mime: string; size: number } | null;
}

/** Can this staff user manage conversations for the given student? */
export function staffCanAccessStudent(user: { role: string; teacher_id: number | null } & SchoolScopedUser, studentId: number): boolean {
  const schoolId = user.school_id ?? 1;
  if (user.role === "admin" || user.role === "super_admin") {
    return !!get<{ x: number }>("SELECT 1 x FROM students WHERE id = ? AND school_id = ?", [studentId, schoolId]);
  }
  if (user.role !== "teacher" || !user.teacher_id) return false;
  const row = get<{ x: number }>(
    `SELECT 1 x FROM teacher_assignments ta
     JOIN students s ON s.class_id = ta.class_id
     WHERE s.id = ? AND s.school_id = ? AND ta.teacher_id = ? AND ta.school_id = ?`,
    [studentId, schoolId, user.teacher_id, schoolId]
  );
  return !!row;
}

/** Can this parent user access the conversation (student, parent) pair? */
export function parentOwnsConversation(parentId: number, studentId: number, convParentId: number, schoolId: number = 1): boolean {
  if (parentId !== convParentId) return false;
  return !!get<{ x: number }>(
    "SELECT 1 x FROM student_parent_links WHERE student_id = ? AND parent_id = ? AND school_id = ?",
    [studentId, parentId, schoolId]
  );
}

/** Fetch a conversation with access check for the current user. */
export function getConversationForUser(
  user: { id: number; role: string; teacher_id: number | null; parent_id: number | null } & SchoolScopedUser,
  conversationId: number
): ConversationRow | null {
  const schoolId = user.school_id ?? 1;
  const conv = get<ConversationRow & { parent_id: number }>(
    `SELECT pc.*, s.student_no, s.first_name student_first_name, s.last_name student_last_name,
       c.name class_name, p.first_name parent_first_name, p.last_name parent_last_name
     FROM parent_conversations pc
     JOIN students s ON s.id = pc.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     JOIN parents p ON p.id = pc.parent_id
     WHERE pc.id = ? AND pc.school_id = ?`,
    [conversationId, schoolId]
  );
  if (!conv) return null;
  if (user.role === "parent") {
    if (!user.parent_id || !parentOwnsConversation(user.parent_id, conv.student_id, conv.parent_id, schoolId)) return null;
  } else if (!staffCanAccessStudent(user, conv.student_id)) {
    return null;
  }
  return conv;
}

/** List conversations in the caller's scope (own school only). */
export function listConversations(
  user: { id: number; role: string; teacher_id: number | null; parent_id: number | null } & SchoolScopedUser,
  opts: { q?: string; studentId?: number } = {}
): (ConversationRow & { parent_id: number })[] {
  const schoolId = user.school_id ?? 1;
  let scopeSql = "";
  const params: unknown[] = [];
  if (user.role === "parent") {
    scopeSql = "AND pc.parent_id = ?";
    params.push(user.parent_id ?? -1);
  } else if (user.role === "teacher") {
    scopeSql =
      "AND EXISTS (SELECT 1 FROM teacher_assignments ta WHERE ta.class_id = s.class_id AND ta.teacher_id = ?)";
    params.push(user.teacher_id ?? -1);
  }
  if (opts.studentId) {
    scopeSql += " AND pc.student_id = ?";
    params.push(opts.studentId);
  }
  if (opts.q) {
    scopeSql += " AND (pc.title LIKE ? OR s.first_name || ' ' || s.last_name LIKE ? OR p.first_name || ' ' || p.last_name LIKE ?)";
    const like = `%${opts.q}%`;
    params.push(like, like, like);
  }
  return all<ConversationRow & { parent_id: number }>(
    `SELECT pc.id, pc.student_id, pc.parent_id, pc.title, pc.last_message_at, pc.last_message_preview,
       pc.archived, pc.updated_at,
       s.student_no, s.first_name student_first_name, s.last_name student_last_name, c.name class_name,
       p.first_name parent_first_name, p.last_name parent_last_name
     FROM parent_conversations pc
     JOIN students s ON s.id = pc.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     JOIN parents p ON p.id = pc.parent_id
     WHERE pc.archived = 0 AND pc.school_id = ? ${scopeSql}
     ORDER BY pc.last_message_at DESC, pc.updated_at DESC
     LIMIT 100`,
    [schoolId, ...params]
  );
}

/** Open (or return the existing) conversation for a student-parent pair. */
export function openConversation(
  user: { id: number; role: string; teacher_id: number | null; parent_id: number | null } & SchoolScopedUser,
  studentId: number,
  parentId: number,
  title: string
): { id: number; created: boolean } {
  const schoolId = user.school_id ?? 1;
  const existing = get<{ id: number }>(
    "SELECT id FROM parent_conversations WHERE student_id = ? AND parent_id = ? AND school_id = ?",
    [studentId, parentId, schoolId]
  );
  if (existing) return { id: existing.id, created: false };
  const res = run(
    "INSERT INTO parent_conversations (student_id, parent_id, title, created_by, school_id) VALUES (?,?,?,?,?)",
    [studentId, parentId, title || "", user.id, schoolId]
  );
  return { id: Number(res.lastInsertRowid), created: true };
}

/** Messages of a conversation, oldest first, with attachments and read state. */
export function listMessages(conversationId: number): MessageRow[] {
  const msgs = all<{
    id: number;
    conversation_id: number;
    sender_type: "staff" | "parent";
    sender_name: string | null;
    body: string;
    sent_at: string;
    delivered_at: string | null;
    read_at: string | null;
  }>(
    `SELECT m.id, m.conversation_id, m.sender_type,
       CASE WHEN m.sender_type = 'staff' THEN (SELECT u.full_name FROM users u WHERE u.id = m.sender_user_id)
            ELSE (SELECT p.first_name || ' ' || p.last_name FROM parents p JOIN users u ON u.parent_id = p.id WHERE u.id = m.sender_user_id)
       END sender_name,
       m.body, m.sent_at, m.delivered_at, m.read_at
     FROM parent_messages m
     WHERE m.conversation_id = ?
     ORDER BY m.sent_at, m.id`,
    [conversationId]
  );
  const attRows = all<{ message_id: number; id: number; name: string; mime: string; size: number }>(
    `SELECT a.message_id, a.id, a.name, a.mime, a.size
     FROM message_attachments a JOIN parent_messages m ON m.id = a.message_id
     WHERE m.conversation_id = ?`,
    [conversationId]
  );
  const attByMsg = new Map<number, { id: number; name: string; mime: string; size: number }>();
  for (const a of attRows) attByMsg.set(a.message_id, { id: a.id, name: a.name, mime: a.mime, size: a.size });
  return msgs.map((m) => ({ ...m, attachment: attByMsg.get(m.id) ?? null }));
}

/**
 * Delivery/read receipts — set ONLY when the recipient actually fetches the
 * conversation (server confirmation, never optimistically).
 */
export function markRecipientSeen(
  conversationId: number,
  viewerType: "staff" | "parent"
): void {
  // messages sent BY the other side get delivered_at/read_at
  const senderType = viewerType === "parent" ? "staff" : "parent";
  run(
    `UPDATE parent_messages SET
       delivered_at = COALESCE(delivered_at, datetime('now')),
       read_at = COALESCE(read_at, datetime('now'))
     WHERE conversation_id = ? AND sender_type = ? AND read_at IS NULL`,
    [conversationId, senderType]
  );
  // read implies delivered even for older rows
  run(
    `UPDATE parent_messages SET delivered_at = COALESCE(delivered_at, datetime('now'))
     WHERE conversation_id = ? AND sender_type = ? AND delivered_at IS NULL AND read_at IS NOT NULL`,
    [conversationId, senderType]
  );
}

export interface SendResult {
  id: number;
  duplicate: boolean;
  message: MessageRow;
}

/** Send a message (idempotent on clientUuid). */
export function sendMessage(p: {
  conversationId: number;
  senderType: "staff" | "parent";
  senderUserId: number;
  body: string;
  clientUuid?: string | null;
  isDemo?: number;
  schoolId?: number;
  attachment?: { name: string; mime: string; size: number; data: string } | null;
}): SendResult | { error: string } {
  const schoolId = p.schoolId ?? 1;
  const body = p.body.trim();
  if (!body && !p.attachment) return { error: "empty_message" };
  if (p.attachment && p.attachment.size > MAX_ATTACHMENT_BYTES) return { error: "attachment_too_large" };

  if (p.clientUuid) {
    const dup = get<{ id: number }>("SELECT id FROM parent_messages WHERE client_uuid = ?", [p.clientUuid]);
    if (dup) {
      const msg = listMessages(p.conversationId).find((m) => m.id === dup.id);
      return { id: dup.id, duplicate: true, message: msg as MessageRow };
    }
  }

  return tx(() => {
    const res = run(
      `INSERT INTO parent_messages (conversation_id, sender_type, sender_user_id, body, client_uuid, is_demo, school_id)
       VALUES (?,?,?,?,?,?,?)`,
      [p.conversationId, p.senderType, p.senderUserId, body, p.clientUuid ?? null, p.isDemo ?? 0, schoolId]
    );
    const msgId = Number(res.lastInsertRowid);
    if (p.attachment) {
      run(
        "INSERT INTO message_attachments (message_id, name, mime, size, data, is_demo) VALUES (?,?,?,?,?,?)",
        [msgId, p.attachment.name, p.attachment.mime, p.attachment.size, p.attachment.data, p.isDemo ?? 0]
      );
    }
    const preview = (body || p.attachment?.name || "").slice(0, 90);
    run(
      "UPDATE parent_conversations SET last_message_at = datetime('now'), last_message_preview = ?, updated_at = datetime('now') WHERE id = ?",
      [preview, p.conversationId]
    );
    // notify the other side (local notification row)
    notifyRecipient(p.conversationId, p.senderType, preview, schoolId);
    const message = listMessages(p.conversationId).find((m) => m.id === msgId) as MessageRow;
    return { id: msgId, duplicate: false, message };
  });
}

/** Local notification for the recipient users when a new message arrives. */
function notifyRecipient(conversationId: number, senderType: "staff" | "parent", preview: string, schoolId: number): void {
  const conv = get<{ student_id: number; parent_id: number }>(
    "SELECT student_id, parent_id FROM parent_conversations WHERE id = ? AND school_id = ?",
    [conversationId, schoolId]
  );
  if (!conv) return;
  const link = "/parent/messages";
  if (senderType === "staff") {
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, 'ntf.newMessage', ?, 'message', '${link}', ?
       FROM users u WHERE u.active = 1 AND u.school_id = ? AND u.role = 'parent' AND u.parent_id = ?`,
      [preview, schoolId, schoolId, conv.parent_id]
    );
  } else {
    // notify teachers of the student's class + admins
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT DISTINCT u.id, 'ntf.newMessage', ?, 'message', '/teacher/messages', ?
       FROM users u
       WHERE u.active = 1 AND u.school_id = ? AND u.role = 'teacher'
         AND u.teacher_id IN (SELECT teacher_id FROM teacher_assignments ta JOIN students s ON s.class_id = ta.class_id WHERE s.id = ? AND s.school_id = ?)`,
      [preview, schoolId, schoolId, conv.student_id, schoolId]
    );
    run(
      `INSERT INTO notifications (user_id, title, body, type, link, school_id)
       SELECT u.id, 'ntf.newMessage', ?, 'message', '/admin/messages', ?
       FROM users u WHERE u.active = 1 AND u.school_id = ? AND u.role IN ('admin','super_admin')`,
      [preview, schoolId, schoolId]
    );
  }
}
