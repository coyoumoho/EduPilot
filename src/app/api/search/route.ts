import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard, parentStudentIds, teacherClassIds } from "@/lib/permissions";
import { all } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/**
 * GET /api/search?q=
 * Global role-scoped search (min 2 chars). Results are grouped per category,
 * capped at 8 hits each. LIKE patterns are escaped (ESCAPE '\') so %, _ and
 * backslashes in the query are matched literally.
 *
 *  - admins/super_admins: students, parents, teachers, classes, subjects,
 *    payments, invoices, announcements;
 *  - teachers: students (assigned classes only), classes (assigned), subjects;
 *  - parents: ONLY their own children and their own payments receipts.
 */

interface Hit {
  id: number;
  title: string;
  sub?: string;
  href?: string;
}

export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "search.use");
  if (denied) return denied;

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return fail("bad_request", 400, "min_chars");

  const SID = schoolIdOf(user);

  const like = `%${q.replace(/([%_\\])/g, "\\$1")}%`; // literal match inside LIKE
  const ESC = `ESCAPE '\\'`;
  const cookieLang = req.cookies.get("edupilot_lang")?.value;
  const lang = cookieLang === "fr" || cookieLang === "en" ? cookieLang : "ar";
  const subjCol = lang === "fr" ? "name_fr" : lang === "en" ? "name_en" : "name_ar";

  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const isTeacher = user.role === "teacher";
  const isParent = user.role === "parent";

  const groups: Record<string, Hit[]> = {};

  if (isAdmin || isTeacher) {
    // students — teachers only within their assigned classes
    const teacherClassFilter = isTeacher
      ? `AND s.class_id IN (${teacherClassIds(user).join(",")})` // [-1] → no rows
      : "";
    groups.students = all<Hit & { student_no: string; class_name: string | null }>(
      `SELECT s.id, s.first_name || ' ' || s.last_name title, s.student_no, c.name class_name
       FROM students s LEFT JOIN classes c ON c.id = s.class_id
       WHERE (s.first_name LIKE ? ${ESC} OR s.last_name LIKE ? ${ESC} OR s.name_ar LIKE ? ${ESC} OR s.student_no LIKE ? ${ESC})
         AND s.status = 'active' AND s.school_id = ? ${teacherClassFilter}
       ORDER BY s.last_name, s.first_name LIMIT 8`,
      [like, like, like, like, SID]
    ).map((r) => ({
      id: r.id,
      title: r.title,
      sub: [r.student_no, r.class_name].filter(Boolean).join(" · "),
      href: isTeacher ? "/teacher/classes" : "/admin/students",
    }));

    // classes — teachers only the ones they are assigned to
    const classScope = isTeacher
      ? `AND c.id IN (${teacherClassIds(user).join(",")})`
      : "";
    groups.classes = all<{ id: number; name: string; room: string | null; level_name: string | null }>(
      `SELECT c.id, c.name, c.room, gl.name level_name
       FROM classes c JOIN grade_levels gl ON gl.id = c.grade_level_id
       WHERE c.name LIKE ? ${ESC} AND c.archived = 0 AND c.school_id = ? ${classScope}
       ORDER BY c.name LIMIT 8`,
      [like, SID]
    ).map((r) => ({
      id: r.id,
      title: r.name,
      sub: r.level_name ?? undefined,
      href: isTeacher ? "/teacher/classes" : "/admin/classes",
    }));

    // subjects
    groups.subjects = all<{ id: number; name: string; code: string }>(
      `SELECT id, ${subjCol} name, code FROM subjects
       WHERE (code LIKE ? ${ESC} OR name_en LIKE ? ${ESC} OR name_fr LIKE ? ${ESC} OR name_ar LIKE ? ${ESC})
         AND school_id = ?
       ORDER BY code LIMIT 8`,
      [like, like, like, like, SID]
    ).map((r) => ({ id: r.id, title: r.name, sub: r.code, href: isTeacher ? undefined : "/admin/subjects" }));
  }

  if (isParent) {
    // parents search ONLY their own children (name, Arabic name or student_no)
    const ids = parentStudentIds(user); // [-1] when none
    groups.students = all<{ id: number; title: string; student_no: string; class_name: string | null }>(
      `SELECT s.id, s.first_name || ' ' || s.last_name title, s.student_no, c.name class_name
       FROM students s LEFT JOIN classes c ON c.id = s.class_id
       WHERE s.id IN (${ids.join(",")}) AND s.status = 'active' AND s.school_id = ?
         AND (s.first_name LIKE ? ${ESC} OR s.last_name LIKE ? ${ESC} OR s.name_ar LIKE ? ${ESC} OR s.student_no LIKE ? ${ESC})
       ORDER BY s.first_name LIMIT 8`,
      [SID, like, like, like, like]
    ).map((r) => ({
      id: r.id,
      title: r.title,
      sub: [r.student_no, r.class_name].filter(Boolean).join(" · "),
      href: `/parent/dashboard?child=${r.id}`,
    }));
  }

  if (isAdmin) {
    groups.parents = all<{ id: number; title: string; code: string; phone: string | null }>(
      `SELECT p.id, p.first_name || ' ' || p.last_name title, p.code, p.phone
       FROM parents p
       WHERE (p.first_name LIKE ? ${ESC} OR p.last_name LIKE ? ${ESC} OR p.name_ar LIKE ? ${ESC} OR p.code LIKE ? ${ESC} OR p.phone LIKE ? ${ESC})
         AND p.archived = 0 AND p.school_id = ?
       ORDER BY p.last_name LIMIT 8`,
      [like, like, like, like, like, SID]
    ).map((r) => ({ id: r.id, title: r.title, sub: [r.code, r.phone].filter(Boolean).join(" · "), href: "/admin/parents" }));

    groups.teachers = all<{ id: number; title: string; employee_no: string }>(
      `SELECT t.id, t.first_name || ' ' || t.last_name title, t.employee_no
       FROM teachers t
       WHERE (t.first_name LIKE ? ${ESC} OR t.last_name LIKE ? ${ESC} OR t.name_ar LIKE ? ${ESC} OR t.employee_no LIKE ? ${ESC})
         AND t.archived = 0 AND t.school_id = ?
       ORDER BY t.last_name LIMIT 8`,
      [like, like, like, like, SID]
    ).map((r) => ({ id: r.id, title: r.title, sub: r.employee_no, href: "/admin/teachers" }));

    groups.payments = all<{ id: number; receipt_no: string; amount: number; payment_date: string; student: string }>(
      `SELECT p.id, p.receipt_no, p.amount, p.payment_date, s.first_name || ' ' || s.last_name student
       FROM payments p JOIN students s ON s.id = p.student_id
       WHERE (p.receipt_no LIKE ? ${ESC} OR p.reference LIKE ? ${ESC}) AND p.school_id = ?
       ORDER BY p.payment_date DESC LIMIT 8`,
      [like, like, SID]
    ).map((r) => ({ id: r.id, title: r.receipt_no, sub: r.student, href: "/admin/finance" }));

    groups.invoices = all<{ id: number; invoice_no: string; period: string | null; status: string; student: string }>(
      `SELECT i.id, i.invoice_no, i.period, i.status, s.first_name || ' ' || s.last_name student
       FROM invoices i JOIN students s ON s.id = i.student_id
       WHERE (i.invoice_no LIKE ? ${ESC} OR s.student_no LIKE ? ${ESC}) AND i.school_id = ?
       ORDER BY i.id DESC LIMIT 8`,
      [like, like, SID]
    ).map((r) => ({ id: r.id, title: r.invoice_no, sub: r.student, href: "/admin/finance" }));

    groups.announcements = all<{ id: number; title: string; publish_date: string }>(
      `SELECT id, title, publish_date FROM announcements
       WHERE title LIKE ? ${ESC} AND school_id = ? ORDER BY publish_date DESC LIMIT 8`,
      [like, SID]
    ).map((r) => ({ id: r.id, title: r.title, href: "/admin/announcements" }));
  }

  if (isParent) {
    // parents search receipts of payments made for their own children
    const ids = parentStudentIds(user);
    groups.payments = all<{ id: number; receipt_no: string; amount: number; payment_date: string; student_id: number }>(
      `SELECT p.id, p.receipt_no, p.amount, p.payment_date, p.student_id
       FROM payments p
       WHERE p.student_id IN (${ids.join(",")}) AND p.school_id = ? AND (p.receipt_no LIKE ? ${ESC} OR p.reference LIKE ? ${ESC})
       ORDER BY p.payment_date DESC LIMIT 8`,
      [SID, like, like]
    ).map((r) => ({
      id: r.id,
      title: r.receipt_no,
      sub: r.payment_date,
      href: `/parent/finance?child=${r.student_id}`,
    }));
  }

  return ok({ q, groups });
}
