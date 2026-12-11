import { NextResponse } from "next/server";
import { publicKeyPem } from "@/lib/entitlement";

/**
 * This deployment's Ed25519 public key (upgrade 0006). A desktop device
 * pins the key of its configured backend on first contact (delivered with
 * the /api/entitlement/verify response) and verifies every cached
 * entitlement token against it while working offline.
 */
export async function GET() {
  try {
    return NextResponse.json({ ok: true, data: { publicKeyPem: publicKeyPem() } });
  } catch {
    return NextResponse.json({ ok: false, code: "server_error" }, { status: 500 });
  }
}
