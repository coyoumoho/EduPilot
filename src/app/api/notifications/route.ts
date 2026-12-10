import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { all, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

export async function GET() {
  const user = await auth();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  const SID = schoolIdOf(user);
  const notifications = all(
    "SELECT id, title, body, type, link, read, created_at FROM notifications WHERE user_id = ? AND school_id = ? ORDER BY created_at DESC LIMIT 30",
    [user.id, SID]
  );
  const unread = notifications.filter((n) => !n.read).length;
  return NextResponse.json({ ok: true, data: { notifications, unread } });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  const SID = schoolIdOf(user);
  const body = (await req.json()) as { action: "read" | "mark_all_read"; id?: number };
  if (body.action === "read" && body.id) {
    run("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ? AND school_id = ?", [body.id, user.id, SID]);
  } else if (body.action === "mark_all_read") {
    run("UPDATE notifications SET read = 1 WHERE user_id = ? AND school_id = ?", [user.id, SID]);
  } else {
    return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
  }
  return NextResponse.json({ ok: true, data: {} });
}
