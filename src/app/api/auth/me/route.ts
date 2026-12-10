import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";

export async function GET() {
  const user = await auth();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  const settings = getSettings(user.school_id ?? 1);
  return NextResponse.json({
    ok: true,
    data: {
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        full_name: user.full_name,
        teacher_id: user.teacher_id,
        parent_id: user.parent_id,
        perm_profile: user.perm_profile ?? null,
        school_id: user.school_id ?? 1,
        is_demo: !!user.is_demo,
      },
      permissions: ROLE_PERMISSIONS[user.role] ?? [],
      settings: {
        demo_mode: settings.demo_mode === "1",
        currency: settings.currency,
        currency_symbol: settings.currency_symbol,
      },
    },
  });
}
