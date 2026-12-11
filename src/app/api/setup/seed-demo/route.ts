import { NextResponse } from "next/server";

/**
 * Demo seeding has been ABOLISHED (Super Admin exclusive authorization).
 * Only a Super Admin may provision users, and demo data is no longer
 * available. This route is kept as a 410 Gone stub so old clients fail
 * gracefully instead of receiving a 404.
 */
export async function POST() {
  return NextResponse.json(
    { ok: false, code: "demo_abolished", message: "Demo mode has been removed. Only a Super Admin can provision access." },
    { status: 410 }
  );
}

export async function GET() {
  return NextResponse.json(
    { ok: false, code: "demo_abolished", message: "Demo mode has been removed." },
    { status: 410 }
  );
}
