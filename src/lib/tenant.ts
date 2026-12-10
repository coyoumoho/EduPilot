import type { NextResponse } from "next/server";
import { get } from "./db";
import { fail } from "./permissions";
import { schoolIdOf } from "./licenses";
import type { AuthUser } from "./auth";

/**
 * Tenant isolation helpers (multi-school SaaS).
 *
 * Rules enforced by every API route:
 *   1. The acting school comes from the authenticated SESSION
 *      (schoolIdOf(user)) — never from a client-supplied value.
 *   2. List queries always filter `school_id = <session school>`.
 *   3. [id] routes verify the record belongs to the session school
 *      (404, so cross-school existence is never even confirmed).
 *   4. Inserts stamp the session school on every row.
 *   5. References (class_id, student_id, teacher_id...) are validated to
 *      belong to the same school before use.
 *
 * The Platform Owner (super_admin) is NOT granted automatic access to
 * school records: on domain routes its session school is used like anyone
 * else's. Owner-only endpoints (schools/plans/licenses) are separate and
 * explicit.
 */

/** Table names allowed in tenant guards (all have school_id columns). */
const TENANT_TABLES = new Set([
  "users", "teachers", "parents", "students", "classes", "subjects",
  "academic_years", "terms", "grade_levels", "grade_categories",
  "teacher_assignments", "timetable_sessions", "timetable_constraints",
  "assignments", "attendance_records", "grades", "observations",
  "student_parent_links", "attendance_scans", "documents",
  "fee_structures", "invoices", "payments", "expenses",
  "announcements", "notifications", "parent_conversations", "parent_messages",
  "import_jobs", "invitations", "schools",
]);

/** True when `table` is a known tenant table with a school_id column. */
export function isTenantTable(table: string): boolean {
  return TENANT_TABLES.has(table);
}

/** Resolve the acting school for the request (session-derived). */
export function sessionSchool(user: AuthUser): number {
  return schoolIdOf(user);
}

/** True when a record exists AND belongs to the given school. */
export function inSchool(table: string, id: number, schoolId: number): boolean {
  if (!isTenantTable(table)) throw new Error(`tenant: table not tenant-scoped: ${table}`);
  return !!get(`SELECT 1 AS x FROM ${table} WHERE id = ? AND school_id = ?`, [id, schoolId]);
}

/**
 * Guard for [id] routes: returns a 404 response when the record is missing
 * OR belongs to another school (so a foreign record's existence is never
 * confirmed), else null when the caller may proceed.
 */
export function tenantGuard(user: AuthUser, table: string, id: number): NextResponse | null {
  if (!isTenantTable(table)) return fail("server_error", 500, "table_not_scoped");
  const sid = sessionSchool(user);
  if (!inSchool(table, id, sid)) return fail("not_found", 404);
  return null;
}

/** SQL fragment for list queries: `AND <alias>.school_id = ?` (or bare column). */
export function schoolClause(alias?: string): string {
  return `AND ${alias ? `${alias}.` : ""}school_id = ?`;
}
