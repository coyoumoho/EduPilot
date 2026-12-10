import { NextResponse } from "next/server";
import { AuthUser, auth } from "./auth";
import { all } from "./db";

/**
 * Role-based access control matrix.
 * Financial permissions are deliberately separate from academic ones:
 * teachers never hold finance permissions; parents only get child-scoped views.
 */
/** Valid permission profiles for admin sub-roles (school owner / accountant / receptionist). */
export const PERM_PROFILES = ["owner", "accountant", "receptionist"] as const;

export const PERMISSIONS = [
  // users & system
  "users.manage", "settings.manage", "backup.manage", "audit.view", "demo.manage",
  "platform.manage", "licenses.manage",
  // people
  "students.read", "students.write", "students.medical",
  "parents.read", "parents.write",
  "teachers.read", "teachers.write",
  // academics
  "academics.manage", // years, terms, grade levels, classes, subjects, assignments
  "timetable.manage",
  "attendance.read", "attendance.write",
  "grades.read", "grades.write",
  "homework.write",
  "observations.write",
  "announcements.write",
  "notifications.read",
  // finance
  "fees.manage", "invoices.manage", "payments.manage", "expenses.manage", "finance.reports",
  // output
  "reports.view", "search.use",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  super_admin: [...PERMISSIONS],
  admin: [
    // school-scoped settings for school administrators/owners (upgrade 0005:
    // settings PUT is fully school-scoped; backup export/restore and demo reset
    // remain platform-only — full-DB operations that must never cross tenants).
    "users.manage", "settings.manage",
    "students.read", "students.write", "students.medical",
    "parents.read", "parents.write", "teachers.read", "teachers.write",
    "academics.manage", "timetable.manage", "attendance.read", "attendance.write",
    "grades.read", "grades.write", "homework.write", "observations.write",
    "announcements.write", "notifications.read",
    "fees.manage", "invoices.manage", "payments.manage", "expenses.manage", "finance.reports",
    "reports.view", "search.use", "audit.view",
  ],
  teacher: [
    "students.read", "attendance.read", "attendance.write",
    "grades.read", "grades.write", "homework.write", "observations.write",
    "notifications.read", "search.use",
  ],
  parent: ["notifications.read", "search.use"],
};

/**
 * Sub-role profiles for administrative staff (Phase 1 roles 3 & 6).
 * The users.role CHECK constraint is fixed at migration time, so Accountant and
 * Receptionist are modelled as permission profiles of the `admin` role and are
 * enforced server-side by can() below — never trusted from the client.
 */
const ADMIN_PROFILES: Record<string, Permission[]> = {
  // School Owner — full school control including administrator management.
  // (upgrade 0005) settings is a school-scoped capability every school admin
  // holds; backup export/restore and demo reset stay platform-only in the API
  // (full-DB operations that must never cross tenants), so they are not part
  // of the school-level matrix at all.
  owner: [
    "users.manage", "settings.manage", "audit.view",
    "students.read", "students.write", "students.medical",
    "parents.read", "parents.write", "teachers.read", "teachers.write",
    "academics.manage", "timetable.manage", "attendance.read", "attendance.write",
    "grades.read", "grades.write", "homework.write", "observations.write",
    "announcements.write", "notifications.read",
    "fees.manage", "invoices.manage", "payments.manage", "expenses.manage", "finance.reports",
    "reports.view", "search.use",
  ],
  accountant: [
    "students.read", "parents.read", "fees.manage", "invoices.manage", "payments.manage",
    "expenses.manage", "finance.reports", "reports.view", "search.use", "notifications.read",
  ],
  receptionist: [
    "students.read", "students.write", "parents.read", "parents.write", "teachers.read",
    "attendance.read", "attendance.write", "announcements.write", "notifications.read", "search.use",
  ],
};

const ADMIN_PROFILE_KEYS = Object.keys(ADMIN_PROFILES);
export function isValidProfile(key: string): boolean {
  return ADMIN_PROFILE_KEYS.includes(key);
}

/** True when this user may create/modify ADMINISTRATOR accounts (school owner or platform). */
export function canManageAdmins(user: { role: string; perm_profile: string | null }): boolean {
  return user.role === "super_admin" || (user.role === "admin" && user.perm_profile === "owner");
}

export function can(user: AuthUser | null, perm: Permission): boolean {
  if (!user) return false;
  const base = ROLE_PERMISSIONS[user.role] ?? [];
  const profile = ADMIN_PROFILES[user.perm_profile ?? ""];
  const effective = profile ? profile.filter((p) => base.includes(p)) : base;
  return effective.includes(perm);
}

// ------------------------------------------------------------------ API helpers

export function ok(data: unknown, init?: number) {
  return NextResponse.json({ ok: true, data }, { status: init ?? 200 });
}

export function fail(code: string, status = 400, message?: string) {
  return NextResponse.json({ ok: false, code, message: message ?? code }, { status });
}

/** Get the authenticated user for an API route or a 401 response. */
export async function requireUser(): Promise<AuthUser | null> {
  return auth();
}

export function guard(user: AuthUser | null, perm: Permission): NextResponse | null {
  if (!user) return fail("unauthorized", 401);
  // Phase 2/12 — a user created with a temporary password (or reset by an admin)
  // must change it before touching any school data. Server-side only, never a
  // client check. The escape hatch is POST /api/profile (self password change),
  // which does not pass through guard().
  if (user.must_change_password) return fail("password_change_required", 403);
  if (!can(user, perm)) return fail("forbidden", 403);
  return null;
}

// ------------------------------------------------------------------ scoping helpers

/** Class ids a teacher is authorized to work with (optionally within given year). */
export function teacherClassIds(user: AuthUser, academicYearId?: number | null): number[] {
  if (user.role === "super_admin" || user.role === "admin") return [];
  if (user.role !== "teacher" || !user.teacher_id) return [-1];
  const rows = all<{ class_id: number }>(
    `SELECT DISTINCT class_id FROM teacher_assignments WHERE teacher_id = ?
     ${academicYearId ? "AND academic_year_id = ?" : ""}`,
    academicYearId ? [user.teacher_id, academicYearId] : [user.teacher_id]
  );
  return rows.length ? rows.map((r) => r.class_id) : [-1];
}

/** Student ids a parent is linked to. Returns [-1] when none (deny-all). */
export function parentStudentIds(user: AuthUser): number[] {
  if (user.role !== "parent" || !user.parent_id) return [-1];
  const rows = all<{ student_id: number }>(
    "SELECT student_id FROM student_parent_links WHERE parent_id = ?",
    [user.parent_id]
  );
  return rows.length ? rows.map((r) => r.student_id) : [-1];
}

export function parseIntDef(v: string | null | undefined, dflt: number): number {
  if (v === null || v === undefined || v === "") return dflt;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
}
