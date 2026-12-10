import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { get } from "@/lib/db";
import { getLicense, licenseState, usage, usageEntries } from "@/lib/licenses";
import { schoolIdOf } from "@/lib/licenses";
import { getSubscription } from "@/lib/subscription";

/**
 * GET /api/license — the caller's school license, computed state, usage and
 * the last successful validation time (Phase 7 usage display + Phase 11
 * "last license validation time" for offline clients). Upgrade 0005 also
 * surfaces the subscription lever and pricing so school admins can see why
 * their sync is refused.
 */
export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const schoolId = Number(req.nextUrl.searchParams.get("school_id")) || schoolIdOf(user);
  const lic = getLicense(schoolId);
  if (!lic) return fail("not_found", 404, "license_not_found");

  const state = licenseState(lic);
  const u = usage(schoolId);
  const sub = getSubscription(schoolId);
  return ok({
    school_id: schoolId,
    license_no: lic.license_no,
    plan_code: lic.plan_code,
    plan_name: lic.plan_name,
    status: lic.status,
    state,
    setup_fee: lic.setup_fee,
    annual_fee: lic.annual_fee,
    subscription_status: sub?.subscription_status ?? "active",
    subscription_effective: sub?.effective ?? "active",
    activated_at: lic.activated_at,
    expires_at: lic.expires_at,
    grace_days: lic.grace_days,
    last_validated_at: lic.last_validated_at,
    usage: usageEntries(lic, u),
    remaining: usageEntries(lic, u).map((e) => ({ kind: e.kind, remaining: Math.max(0, e.max - e.used) })),
  });
}
