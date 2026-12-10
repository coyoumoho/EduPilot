import { get } from "./db";
import { licenseState, type LicenseState } from "./licenses";

/**
 * Subscription enforcement (upgrade 0005).
 *
 * Business model: 500 MAD one-time setup fee + 600 MAD annual subscription per
 * school. Every school carries an explicit `subscription_status` lever the
 * Platform Super Admin controls (active / inactive / suspended), which rides
 * on top of the license lifecycle that already existed (trial → active →
 * grace → expired, administratively suspendable).
 *
 * Enforcement policy:
 *   - SYNC (push/pull) is allowed only while the effective subscription is
 *     active or trial. inactive / suspended / expired subscriptions are
 *     rejected server-side; grace (recently expired, inside the grace window)
 *     keeps read access — pull allowed, push rejected.
 *   - ACCESS (login + live sessions) is blocked when the school or the
 *     subscription is administratively suspended. A merely inactive
 *     subscription or an expired license does NOT lock users out (Phase 7
 *     policy preserved: historical data stays reachable, no new records, no
 *     sync).
 *   - The Platform Super Admin account is exempt: it must always be able to
 *     reach the owner console to reactivate a school.
 */

export type SubscriptionStatus = "active" | "inactive" | "suspended";
export type SyncMode = "pull" | "push";
export type EffectiveSubscription = "active" | "trial" | "grace" | "inactive" | "expired" | "suspended";

export interface SubscriptionSnapshot {
  school_id: number;
  school_status: string;
  subscription_status: SubscriptionStatus;
  license_state: LicenseState | null;
  setup_fee: number;
  annual_fee: number;
  expires_at: string | null;
  license_no: string | null;
  effective: EffectiveSubscription;
}

interface SchoolSubRow {
  school_id: number;
  school_status: string;
  subscription_status: SubscriptionStatus;
  lic_status: string | null;
  expires_at: string | null;
  grace_days: number | null;
  setup_fee: number | null;
  annual_fee: number | null;
  license_no: string | null;
}

/** Everything needed to judge a school's subscription in one query. */
export function getSubscription(schoolId: number): SubscriptionSnapshot | null {
  const row = get<SchoolSubRow>(
    `SELECT s.id school_id, s.status school_status, s.subscription_status,
            l.status lic_status, l.expires_at, l.grace_days, l.setup_fee, l.annual_fee, l.license_no
     FROM schools s
     LEFT JOIN school_licenses l ON l.id = (
       SELECT id FROM school_licenses WHERE school_id = s.id ORDER BY id DESC LIMIT 1
     )
     WHERE s.id = ?`,
    [schoolId]
  );
  if (!row) return null;
  const licState = row.lic_status
    ? licenseState({ status: row.lic_status, expires_at: row.expires_at, grace_days: row.grace_days ?? 0 })
    : null;
  return {
    school_id: row.school_id,
    school_status: row.school_status,
    subscription_status: row.subscription_status,
    license_state: licState,
    setup_fee: row.setup_fee ?? 500,
    annual_fee: row.annual_fee ?? 600,
    expires_at: row.expires_at ?? null,
    license_no: row.license_no ?? null,
    effective: effectiveSubscription(row, licState),
  };
}

/** One badge value for the Super Admin console. */
function effectiveSubscription(
  row: Pick<SchoolSubRow, "school_status" | "subscription_status">,
  licState: LicenseState | null
): EffectiveSubscription {
  if (row.school_status === "suspended" || row.school_status === "archived") return "suspended";
  if (row.subscription_status === "suspended") return "suspended";
  if (row.subscription_status === "inactive") return "inactive";
  if (licState === null) return "inactive";
  if (licState === "suspended") return "suspended";
  if (licState === "expired") return "expired";
  if (licState === "grace") return "grace";
  return licState; // active | trial
}

/**
 * Denial code for a sync attempt, or null when the sync may proceed.
 * pull: allowed while active/trial/grace (read stays available in grace).
 * push: allowed only while active/trial (grace is read-only).
 */
export function syncDenial(schoolId: number, mode: SyncMode): string | null {
  const sub = getSubscription(schoolId);
  if (!sub) return "subscription_inactive";
  if (sub.school_status === "suspended" || sub.school_status === "archived") return "subscription_suspended";
  if (sub.subscription_status === "suspended") return "subscription_suspended";
  if (sub.subscription_status === "inactive") return "subscription_inactive";
  if (sub.license_state === "suspended") return "subscription_suspended";
  if (sub.license_state === "expired") return "subscription_expired";
  if (sub.license_state === null) return "subscription_inactive";
  if (sub.license_state === "grace" && mode === "push") return "subscription_grace";
  return null;
}

/**
 * True when the school's platform access is administratively blocked —
 * logins are refused and live sessions stop resolving. A merely inactive
 * subscription or an expired license does NOT block access (read-only
 * policy); only suspension does.
 */
export function schoolAccessBlocked(schoolId: number): boolean {
  const sub = getSubscription(schoolId);
  if (!sub) return true;
  if (sub.school_status === "suspended" || sub.school_status === "archived") return true;
  if (sub.subscription_status === "suspended") return true;
  if (sub.license_state === "suspended") return true;
  return false;
}
