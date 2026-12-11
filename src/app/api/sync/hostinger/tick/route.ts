import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { runCycle, isHostingerConfigured } from "@/lib/hostinger-sync";

/**
 * POST /api/sync/hostinger/tick
 *
 * One bi-directional sync cycle: push pending mutations to Hostinger, then
 * pull remote changes. Called by the client AppProvider every 5 minutes
 * (online) and immediately after every successful outbox replay.
 *
 * Auth: any signed-in user — but the call is a no-op when Hostinger is not
 * configured (standalone mode). The cycle is best-effort: network failures
 * do not affect the user's session.
 */
export async function POST() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (!isHostingerConfigured()) {
    return ok({ configured: false, code: "hostinger_not_configured" });
  }
  const result = await runCycle();
  if (!result.ok && result.code && result.code !== "hostinger_not_configured") {
    // Network errors are reported but not fatal — the client keeps its cache.
    return NextResponse.json({ ok: false, code: result.code, message: result.message }, { status: 200 });
  }
  return ok(result);
}
