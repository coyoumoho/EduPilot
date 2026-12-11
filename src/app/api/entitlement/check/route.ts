import { NextRequest, NextResponse } from "next/server";
import { get } from "@/lib/db";
import { verifyToken, signEntitlement, publicKeyPem } from "@/lib/entitlement";

/**
 * Revocation probe (upgrade 0006).
 *
 * The desktop sends the entitlement token a backend previously signed; this
 * endpoint verifies the signature against THIS deployment's public key and
 * answers with the user's CURRENT status — so a device that comes back
 * online immediately learns whether the Super Admin revoked the account,
 * even before the local database knows. `valid:false` = revoked/disabled.
 */
export async function POST(req: NextRequest) {
  try {
    const { token } = (await req.json()) as { token?: string };
    if (!token || typeof token !== "string") {
      return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
    }
    const payload = verifyToken(token, publicKeyPem());
    if (!payload) {
      return NextResponse.json({ ok: true, data: { valid: false, status: "entitlement_invalid" } });
    }
    const user = get<{ active: number; status: string; is_demo: number }>(
      "SELECT active, status, is_demo FROM users WHERE id = ?",
      [payload.userId]
    );
    if (!user) {
      return NextResponse.json({ ok: true, data: { valid: false, status: "revoked" } });
    }
    if (!user.active || user.status !== "active" || user.is_demo) {
      return NextResponse.json({ ok: true, data: { valid: false, status: user.status === "suspended" ? "suspended" : "revoked" } });
    }
    // still valid: hand back a refreshed token (lastVerifiedAt bumped)
    const now = new Date().toISOString();
    const fresh = signEntitlement({
      v: 1,
      userId: payload.userId,
      username: payload.username,
      role: payload.role,
      permProfile: payload.permProfile,
      schoolId: payload.schoolId,
      status: "active",
      deviceId: payload.deviceId,
      issuedAt: payload.issuedAt,
      lastVerifiedAt: now,
    });
    return NextResponse.json({ ok: true, data: { valid: true, status: "active", token: fresh } });
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}

