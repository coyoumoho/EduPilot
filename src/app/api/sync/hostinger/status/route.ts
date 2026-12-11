import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { hostingerStatus } from "@/lib/hostinger-sync";

/**
 * GET /api/sync/hostinger/status
 *
 * Returns the current Hostinger sync configuration + pending-push count
 * + last pull cursor. Used by the Super Admin dashboard / settings page.
 */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  return ok(hostingerStatus());
}
