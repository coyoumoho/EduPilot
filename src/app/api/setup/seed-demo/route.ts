import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { seedDemo, isDemoDataPresent } from "@/lib/seed";
import { getSettings, setSettings } from "@/lib/settings";
import { db } from "@/lib/db";

/** Seed demo data. Allowed when: user is super_admin, OR the system is brand-new
 *  (no users yet — upgrade 0005: the migration-seeded platform Super Admin does
 *  not count as a real user, so a fresh install can still seed the demo). */
export async function POST() {
  // idempotent probe first: knowing that demo data exists is not sensitive and
  // keeps unauthenticated re-runs (CI/e2e) returning the explicit state.
  if (isDemoDataPresent()) {
    return NextResponse.json({ ok: false, code: "demo_already_present" }, { status: 409 });
  }
  const user = await auth();
  const hasUsers = (db.prepare("SELECT COUNT(*) n FROM users WHERE role != 'super_admin'").get() as { n: number }).n > 0;
  if (hasUsers && !(user && user.role === "super_admin")) {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }
  const counts = seedDemo();
  setSettings({ demo_mode: "1" });
  return NextResponse.json({ ok: true, data: { counts, demo_mode: getSettings().demo_mode === "1" } });
}
