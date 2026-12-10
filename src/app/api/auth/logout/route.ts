import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth, destroySession, auditLog, SESSION_COOKIE } from "@/lib/auth";

export async function POST() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  const user = await auth();
  if (token) destroySession(token);
  if (user) auditLog(user.id, "logout", "user", user.id);
  const res = NextResponse.json({ ok: true, data: { redirect: "/login" } });
  res.cookies.set({ name: SESSION_COOKIE, value: "", path: "/", expires: new Date(0) });
  return res;
}
