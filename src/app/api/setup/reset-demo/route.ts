import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { resetDemo } from "@/lib/seed";
import { getSettings } from "@/lib/settings";

export async function POST() {
  const user = await auth();
  if (!user || user.role !== "super_admin") {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }
  resetDemo();
  return NextResponse.json({ ok: true, data: { demo_mode: getSettings().demo_mode === "1" } });
}
