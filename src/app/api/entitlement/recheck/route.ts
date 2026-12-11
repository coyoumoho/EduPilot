import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { recheckCurrentUser } from "@/lib/entitlement";

/**
 * Client-driven revocation probe (upgrade 0006).
 *
 * The app provider pings this on launch, on regaining connectivity and on
 * its periodic sync cycle. Strict deployments re-check the signed-in user's
 * cached entitlement against the remote backend; if the Super Admin revoked
 * the account, this endpoint applies the kill locally (status `revoked`,
 * cached entitlement wiped, live sessions deleted — including the caller's)
 * and answers `account_revoked`, which the client turns into a locked
 * screen with a clear "revoked by the Super Admin" message. Standalone
 * deployments answer with the local status (nothing to probe remotely).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await auth();
    if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
    let deviceId = "";
    try {
      deviceId = ((await req.json()) as { deviceId?: string })?.deviceId ?? "";
    } catch {
      /* empty body allowed */
    }
    const result = await recheckCurrentUser(user.id, user.username, deviceId);
    if (!result.ok) {
      return NextResponse.json({ ok: false, code: result.code ?? "account_revoked" }, { status: 403 });
    }
    return NextResponse.json({ ok: true, data: { status: result.status ?? "active" } });
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}
