import { NextResponse } from "next/server";

/**
 * Demo reset has been ABOLISHED (Super Admin exclusive authorization).
 * Demo mode no longer exists; this route is kept as a 410 Gone stub so
 * old clients fail gracefully instead of receiving a 404.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, code: "demo_abolished", message: "Demo mode has been removed." },
    { status: 410 }
  );
}

export async function GET() {
  return NextResponse.json(
    { ok: false, code: "demo_abolished", message: "Demo mode has been removed." },
    { status: 410 }
  );
}
