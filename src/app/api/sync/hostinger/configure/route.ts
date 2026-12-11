import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail } from "@/lib/permissions";
import { configureHostinger, clearHostingerConfig } from "@/lib/hostinger-sync";

/**
 * POST /api/sync/hostinger/configure
 *
 * Super Admin only. Persists the Hostinger backend URL, shared token, and
 * school id the local deployment should sync against. Replaces any prior
 * configuration. The configuration is stored in the data directory
 * (hostinger-url.txt / hostinger-token.txt / hostinger-school-id.txt) so
 * it survives app restarts and is not coupled to the SQLite database.
 *
 * Body: { url, token, schoolId }  |  { action: 'clear' }
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  if (user.role !== "super_admin") return fail("forbidden", 403);

  const body = (await req.json()) as { url?: string; token?: string; schoolId?: number; action?: string };
  if (body.action === "clear") {
    clearHostingerConfig();
    return ok({ configured: false });
  }
  if (!body.url || !body.token || !body.schoolId) {
    return fail("bad_request", 400, "url, token, schoolId are required");
  }
  try {
    configureHostinger(body.url, body.token, Number(body.schoolId));
    return ok({ configured: true, url: body.url, schoolId: Number(body.schoolId) });
  } catch (err) {
    return fail("bad_request", 400, String((err as Error).message || err));
  }
}
