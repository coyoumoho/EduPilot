import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get } from "@/lib/db";
import { listConversations, openConversation, staffCanAccessStudent } from "@/lib/messaging";
import { parentStudentIds } from "@/lib/permissions";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/messages/conversations?q=&student_id= — conversations in the
 * caller's scope (teachers: students of their classes; admin: all;
 * parents: own children only).
 *
 * POST /api/messages/conversations — { student_id, parent_id, title } — open
 * (or reuse) a conversation thread for a student-parent pair. Staff only;
 * the teacher must be assigned to the student's class (validated server-side).
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const p = req.nextUrl.searchParams;
  const rows = listConversations(user, {
    q: (p.get("q") ?? "").trim() || undefined,
    studentId: Number(p.get("student_id")) || undefined,
  });

  // parent scope safety: the lib already filters by parent_id — double-check
  if (user.role === "parent") {
    const allowed = new Set(parentStudentIds(user));
    return ok({ conversations: rows.filter((r) => allowed.has(r.student_id)) });
  }
  return ok({ conversations: rows });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role === "parent") return fail("forbidden", 403);

  const body = (await req.json().catch(() => null)) as
    | { student_id?: number; parent_id?: number; title?: string; clientUuid?: string }
    | null;
  const SID = schoolIdOf(user);
  const studentId = Number(body?.student_id) || 0;
  const parentId = Number(body?.parent_id) || 0;
  if (!studentId || !parentId) return fail("bad_request", 400, "missing_fields");

  // server-side authorization: teacher must teach this student's class
  // (staffCanAccessStudent also verifies the student belongs to our school)
  if (!staffCanAccessStudent(user, studentId)) return fail("forbidden", 403);

  // the parent must actually be linked to the student
  const link = get<{ x: number }>(
    "SELECT 1 x FROM student_parent_links WHERE student_id = ? AND parent_id = ? AND school_id = ?",
    [studentId, parentId, SID]
  );
  if (!link) return fail("bad_request", 400, "parent_not_linked");

  if (body?.clientUuid) {
    // idempotent open: a replay returns the same conversation
    const existing = get<{ id: number }>(
      "SELECT id FROM parent_conversations WHERE student_id = ? AND parent_id = ? AND school_id = ?",
      [studentId, parentId, SID]
    );
    if (existing) return ok({ id: existing.id, created: false, duplicate: true });
  }

  const result = openConversation(user, studentId, parentId, String(body?.title ?? "").slice(0, 120));
  auditLog(user.id, "create", "parent_conversation", result.id, { student_id: studentId, parent_id: parentId });
  return ok({ id: result.id, created: result.created }, 201);
}
