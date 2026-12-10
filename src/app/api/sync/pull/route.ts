import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { all } from "@/lib/db";
import { teacherClassIds, parentStudentIds } from "@/lib/permissions";
import { currentAcademicYearId, schoolToday } from "@/lib/settings";
import { schoolIdOf } from "@/lib/licenses";
import { syncDenial } from "@/lib/subscription";

/**
 * GET /api/sync/pull?since=ISO — INCREMENTAL synchronization download.
 * Returns only rows whose updated_at/created_at is newer than `since`, scoped
 * to what the caller is authorized to see. Clients keep their localStorage
 * caches and call this after reconnecting (never transferring all records
 * repeatedly). The response also carries the sync cursor (server time).
 *
 * Scope rules (server-side):
 * - parent: own children only — students, grades, attendance, timetable of the
 *   child's class, invoices/payments, announcements, messages, notifications.
 * - teacher: assigned classes — students, classes, subjects, timetable,
 *   assignments, grades, attendance, announcements, messages, notifications.
 * - admin/super_admin: full registry of school tables (own school only).
 *
 * SUBSCRIPTION ENFORCEMENT (upgrade 0005): pulling requires an active (or
 * trial, or in-grace read-only) subscription — inactive / suspended / expired
 * subscriptions get a 403 subscription_* rejection. The offline client keeps
 * its local cache and simply stops receiving updates until reactivation.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const SID = schoolIdOf(user);

  // Subscription gate (upgrade 0005) — see header comment.
  const denial = syncDenial(SID, "pull");
  if (denial) return fail(denial, 403, denial);
  const since = (req.nextUrl.searchParams.get("since") ?? "").trim();
  const sinceOk = /^\d{4}-\d{2}-\d{2}T/.test(since) ? since : "1970-01-01T00:00:00Z";
  const yearId = currentAcademicYearId(SID) ?? -1;

  const q = <T>(sql: string, params: unknown[] = []) => all<T>(sql, params);
  const out: Record<string, unknown[]> = {};

  const announcements = q(
    `SELECT id, title, body, audience, class_id, priority, publish_date, expiry_date, updated_at
     FROM announcements WHERE updated_at > ? AND school_id = ? AND (expiry_date IS NULL OR expiry_date >= ?) ORDER BY updated_at LIMIT 200`,
    [sinceOk, SID, schoolToday(SID)]
  );
  if (announcements.length) out.announcements = announcements;

  const notifications = q(
    "SELECT id, title, body, type, link, read, created_at FROM notifications WHERE user_id = ? AND school_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 100",
    [user.id, SID, sinceOk]
  );
  if (notifications.length) out.notifications = notifications;

  // conversations + messages in scope (all roles) — never across schools
  const convScope =
    user.role === "parent"
      ? "pc.parent_id = ?"
      : user.role === "teacher"
        ? "EXISTS (SELECT 1 FROM teacher_assignments ta JOIN students s ON s.class_id = ta.class_id WHERE s.id = pc.student_id AND ta.teacher_id = ?)"
        : "1=1";
  const convParam = user.role === "parent" ? [user.parent_id ?? -1] : user.role === "teacher" ? [user.teacher_id ?? -1] : [];
  const conversations = q(
    `SELECT pc.id, pc.student_id, pc.parent_id, pc.title, pc.last_message_at, pc.last_message_preview, pc.updated_at
     FROM parent_conversations pc WHERE pc.updated_at > ? AND pc.school_id = ? AND ${convScope} ORDER BY pc.updated_at LIMIT 100`,
    [sinceOk, SID, ...convParam]
  );
  if (conversations.length) out.conversations = conversations;
  const convIds = conversations.map((c) => (c as { id: number }).id);
  if (convIds.length) {
    const ph = convIds.map(() => "?").join(",");
    const messages = q(
      `SELECT id, conversation_id, sender_type, sender_user_id, body, sent_at, delivered_at, read_at, created_at
       FROM parent_messages WHERE created_at > ? AND school_id = ? AND conversation_id IN (${ph}) ORDER BY sent_at LIMIT 300`,
      [sinceOk, SID, ...convIds]
    );
    if (messages.length) out.messages = messages;
  }

  if (user.role === "parent") {
    const ids = parentStudentIds(user);
    if (ids.length && ids[0] !== -1) {
      const ph = ids.map(() => "?").join(",");
      out.students = q(
        `SELECT id, student_no, first_name, last_name, class_id, status, updated_at FROM students
         WHERE id IN (${ph}) AND school_id = ? AND updated_at > ?`,
        [...ids, SID, sinceOk]
      );
      out.grades = q(
        `SELECT id, student_id, subject_id, class_id, term_id, score, max_score, coefficient, title, exam_date, updated_at
         FROM grades WHERE student_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 300`,
        [...ids, SID, sinceOk]
      );
      out.attendance = q(
        `SELECT id, student_id, class_id, date, status, reason, updated_at FROM attendance_records
         WHERE student_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 300`,
        [...ids, SID, sinceOk]
      );
      out.invoices = q(
        `SELECT id, invoice_no, student_id, period, issue_date, due_date, status, updated_at FROM invoices
         WHERE student_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 100`,
        [...ids, SID, sinceOk]
      );
      out.payments = q(
        `SELECT id, receipt_no, student_id, amount, method, payment_date, updated_at FROM payments
         WHERE student_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 100`,
        [...ids, SID, sinceOk]
      );
      const classIds = [...new Set(out.students.map((s) => (s as { class_id: number }).class_id).filter(Boolean))];
      if (classIds.length) {
        const cph = classIds.map(() => "?").join(",");
        out.timetable = q(
          `SELECT id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, locked FROM timetable_sessions
           WHERE class_id IN (${cph}) AND academic_year_id = ? AND school_id = ?`,
          [...classIds, yearId, SID]
        );
        out.assignments = q(
          `SELECT id, class_id, subject_id, teacher_id, title, description, assigned_date, due_date, status, updated_at
           FROM assignments WHERE class_id IN (${cph}) AND school_id = ? AND updated_at > ? LIMIT 200`,
          [...classIds, SID, sinceOk]
        );
      }
    }
  } else if (user.role === "teacher") {
    const classIds = teacherClassIds(user, yearId);
    if (classIds.length && classIds[0] !== -1) {
      const ph = classIds.map(() => "?").join(",");
      out.classes = q(`SELECT id, name, room, capacity, academic_year_id, updated_at FROM classes WHERE id IN (${ph}) AND school_id = ?`, [...classIds, SID]);
      out.students = q(
        `SELECT id, student_no, first_name, last_name, class_id, status, updated_at FROM students
         WHERE class_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 400`,
        [...classIds, SID, sinceOk]
      );
      out.timetable = q(
        `SELECT id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, locked FROM timetable_sessions
         WHERE class_id IN (${ph}) AND academic_year_id = ? AND school_id = ?`,
        [...classIds, yearId, SID]
      );
      out.assignments = q(
        `SELECT id, class_id, subject_id, teacher_id, title, description, assigned_date, due_date, status, updated_at
         FROM assignments WHERE class_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 200`,
        [...classIds, SID, sinceOk]
      );
      out.grades = q(
        `SELECT id, student_id, subject_id, class_id, term_id, score, max_score, coefficient, title, exam_date, updated_at
         FROM grades WHERE class_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 400`,
        [...classIds, SID, sinceOk]
      );
      out.attendance = q(
        `SELECT id, student_id, class_id, date, status, reason, updated_at FROM attendance_records
         WHERE class_id IN (${ph}) AND school_id = ? AND updated_at > ? LIMIT 400`,
        [...classIds, SID, sinceOk]
      );
      out.subjects = q("SELECT id, code, name_en, name_fr, name_ar, coefficient FROM subjects WHERE school_id = ?", [SID]);
    }
  } else {
    // administration: registry-level sync — own school only
    out.classes = q(`SELECT id, name, room, capacity, academic_year_id, updated_at FROM classes WHERE academic_year_id = ? AND school_id = ? AND updated_at > ?`, [yearId, SID, sinceOk]);
    out.students = q(
      `SELECT id, student_no, first_name, last_name, class_id, status, updated_at FROM students WHERE school_id = ? AND updated_at > ? LIMIT 400`,
      [SID, sinceOk]
    );
    out.teachers = q(
      `SELECT id, employee_no, first_name, last_name, email, phone, archived, updated_at FROM teachers WHERE school_id = ? AND updated_at > ? LIMIT 200`,
      [SID, sinceOk]
    );
    out.parents = q(
      `SELECT id, code, first_name, last_name, phone, email, archived, updated_at FROM parents WHERE school_id = ? AND updated_at > ? LIMIT 200`,
      [SID, sinceOk]
    );
    out.invoices = q(
      `SELECT id, invoice_no, student_id, period, issue_date, due_date, status, updated_at FROM invoices WHERE school_id = ? AND updated_at > ? LIMIT 200`,
      [SID, sinceOk]
    );
    out.payments = q(
      `SELECT id, receipt_no, student_id, amount, method, payment_date, updated_at FROM payments WHERE school_id = ? AND updated_at > ? LIMIT 200`,
      [SID, sinceOk]
    );
    out.expenses = q(
      `SELECT id, category, description, amount, expense_date, updated_at FROM expenses WHERE school_id = ? AND updated_at > ? LIMIT 200`,
      [SID, sinceOk]
    );
    out.timetable = q(
      `SELECT id, class_id, subject_id, teacher_id, day_of_week, start_time, end_time, room, locked FROM timetable_sessions WHERE academic_year_id = ? AND school_id = ?`,
      [yearId, SID]
    );
    out.subjects = q("SELECT id, code, name_en, name_fr, name_ar, coefficient FROM subjects WHERE school_id = ?", [SID]);
  }

  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(out)) counts[k] = v.length;
  return ok({ since: sinceOk, cursor: new Date().toISOString(), counts, data: out });
}
