import { all, get, run } from "./db";
import type { AuthUser } from "./auth";

/**
 * School License Management — state machine, usage counting and enforcement.
 *
 * License states:
 *   trial    — explicitly flagged trial license
 *   active   — valid until expires_at
 *   grace    — past expires_at but within grace_days (read-only access policy)
 *   expired  — past the grace window
 *   suspended— administratively suspended by the Platform Owner
 *
 * Enforcement policy (Phase 7 of the license upgrade):
 *   - creating new teacher/parent/student/admin records is allowed only while
 *     the license is trial|active (grace = restricted access, no new accounts)
 *   - existing users are NEVER auto-deactivated and historical data is NEVER
 *     deleted when a license lapses.
 */

export type LicenseState = "trial" | "active" | "grace" | "expired" | "suspended";
export type UsageKind = "admins" | "teachers" | "parents" | "students";

export interface PlanRow {
  id: number;
  code: string;
  name: string;
  max_admins: number;
  max_teachers: number;
  max_parents: number;
  max_students: number;
  max_devices: number | null;
  is_custom: number;
  active: number;
}

export interface LicenseRow {
  id: number;
  school_id: number;
  plan_id: number;
  license_no: string;
  status: string;
  activated_at: string | null;
  expires_at: string | null;
  grace_days: number;
  last_validated_at: string | null;
  plan_code: string;
  plan_name: string;
  max_admins: number;
  max_teachers: number;
  max_parents: number;
  max_students: number;
  max_devices: number | null;
  /** MAD pricing snapshot on this license (upgrade 0005). */
  setup_fee: number;
  annual_fee: number;
}

export interface Usage {
  admins: number;
  teachers: number;
  parents: number;
  students: number;
}

export interface UsageEntry {
  kind: UsageKind;
  used: number;
  max: number;
}

/** Compute the effective license state from the raw row. */
export function licenseState(lic: Pick<LicenseRow, "status" | "expires_at" | "grace_days">): LicenseState {
  if (lic.status === "suspended") return "suspended";
  const now = Date.now();
  const exp = lic.expires_at ? Date.parse(`${lic.expires_at.replace(" ", "T")}Z`) : NaN;
  if (!Number.isNaN(exp)) {
    if (now <= exp) return lic.status === "trial" ? "trial" : "active";
    const graceMs = (lic.grace_days ?? 0) * 864e5;
    if (now <= exp + graceMs) return "grace";
    return "expired";
  }
  return lic.status === "trial" ? "trial" : "active";
}

/** Whether new accounts of any type may be created under the license. */
export function allowsCreation(state: LicenseState): boolean {
  return state === "active" || state === "trial";
}

/** Latest license for a school (joined with its plan). */
export function getLicense(schoolId: number): LicenseRow | undefined {
  return get<LicenseRow>(
    `SELECT l.id, l.school_id, l.plan_id, l.license_no, l.status, l.activated_at, l.expires_at,
            l.grace_days, l.last_validated_at, l.setup_fee, l.annual_fee,
            p.code plan_code, p.name plan_name, p.max_admins, p.max_teachers, p.max_parents,
            p.max_students, p.max_devices
     FROM school_licenses l JOIN subscription_plans p ON p.id = l.plan_id
     WHERE l.school_id = ? ORDER BY l.id DESC LIMIT 1`,
    [schoolId]
  );
}

/** Active-people counts used for license limits. */
export function usage(schoolId: number): Usage {
  const admins =
    get<{ n: number }>("SELECT COUNT(*) n FROM users WHERE role IN ('admin','super_admin') AND school_id = ?", [schoolId])?.n ?? 0;
  const teachers = get<{ n: number }>("SELECT COUNT(*) n FROM teachers WHERE archived = 0 AND school_id = ?", [schoolId])?.n ?? 0;
  const parents = get<{ n: number }>("SELECT COUNT(*) n FROM parents WHERE archived = 0 AND school_id = ?", [schoolId])?.n ?? 0;
  const students = get<{ n: number }>("SELECT COUNT(*) n FROM students WHERE status = 'active' AND school_id = ?", [schoolId])?.n ?? 0;
  return { admins, teachers, parents, students };
}

export function usageEntries(lic: LicenseRow, u: Usage): UsageEntry[] {
  return [
    { kind: "admins", used: u.admins, max: lic.max_admins },
    { kind: "teachers", used: u.teachers, max: lic.max_teachers },
    { kind: "parents", used: u.parents, max: lic.max_parents },
    { kind: "students", used: u.students, max: lic.max_students },
  ];
}

export interface LicenseDenial {
  state: LicenseState;
  kind: UsageKind;
  used: number;
  max: number;
}

/**
 * Check whether one more record of `kind` may be created for the school.
 * Returns null when allowed, or the reason of denial.
 */
export function checkLimit(schoolId: number, kind: UsageKind): LicenseDenial | null {
  const lic = getLicense(schoolId);
  if (!lic) return { state: "expired", kind, used: 0, max: 0 };
  const state = licenseState(lic);
  if (!allowsCreation(state)) return { state, kind, used: 0, max: 0 };
  const u = usage(schoolId);
  const field = `max_${kind}` as "max_admins" | "max_teachers" | "max_parents" | "max_students";
  const used = u[kind];
  const max = lic[field];
  if (max !== null && max >= 0 && used >= max) return { state, kind, used, max };
  // update the "last validated" watermark on successful checks
  run("UPDATE school_licenses SET last_validated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?", [lic.id]);
  return null;
}

/** The school a user belongs to (default 1 for legacy rows). */
export function schoolIdOf(user: AuthUser): number {
  return user.school_id ?? 1;
}
