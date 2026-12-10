import { NextRequest } from "next/server";
import { auth, auditLog } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get } from "@/lib/db";
import { getSettings, setSettings } from "@/lib/settings";
import { resetDemo } from "@/lib/seed";
import { schoolIdOf } from "@/lib/licenses";

const PUBLIC_KEYS = [
  "school_name_ar", "school_name_fr", "school_name_en", "address", "phone", "email", "logo",
  "default_lang", "currency", "currency_symbol", "tz", "grade_max", "pass_mark", "rounding",
  "current_academic_year_id", "demo_mode", "setup_complete",
  "notify_announcements", "notify_payments", "notify_homework",
] as const;

/** GET /api/settings — public subset, any authenticated user (own school). */
export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const s = getSettings(schoolIdOf(user)) as unknown as Record<string, string>;
  const out: Record<string, string> = {};
  for (const k of PUBLIC_KEYS) out[k] = s[k] ?? "";
  return ok(out);
}

interface SettingsPut {
  school_name_ar?: string;
  school_name_fr?: string;
  school_name_en?: string;
  address?: string;
  phone?: string;
  email?: string;
  logo?: string;
  default_lang?: "ar" | "fr" | "en";
  currency?: string;
  currency_symbol?: string;
  tz?: string;
  grade_max?: number | string;
  pass_mark?: number | string;
  rounding?: number | string;
  current_academic_year_id?: number | string;
  notify_announcements?: boolean;
  notify_payments?: boolean;
  notify_homework?: boolean;
  clientUuid?: string;
}

/** PUT /api/settings — update school settings. Perm settings.manage (admin/owner).
 *  Writes the ACTING school's own settings (schoolIdOf(user)). */
export async function PUT(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "settings.manage");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const body = (await req.json()) as SettingsPut;
  const existing = getSettings(SID);

  const values: Record<string, string> = {};
  const strings = ["school_name_ar", "school_name_fr", "school_name_en", "address", "phone", "email", "logo", "currency", "currency_symbol", "tz"];
  const rec = body as unknown as Record<string, unknown>;
  for (const k of strings) {
    if (rec[k] !== undefined) values[k] = String(rec[k]).trim();
  }

  if (body.default_lang !== undefined) {
    if (!["ar", "fr", "en"].includes(body.default_lang)) return fail("bad_request", 400, "invalid_lang");
    values.default_lang = body.default_lang;
  }

  // numeric grading rules
  const gradeMax = body.grade_max !== undefined ? Number(body.grade_max) : Number(existing.grade_max);
  const passMark = body.pass_mark !== undefined ? Number(body.pass_mark) : Number(existing.pass_mark);
  const rounding = body.rounding !== undefined ? Number(body.rounding) : Number(existing.rounding);
  if (!(gradeMax > 0) || isNaN(gradeMax)) return fail("bad_request", 400, "invalid_grade_max");
  if (isNaN(passMark) || passMark < 0 || passMark > gradeMax) return fail("bad_request", 400, "invalid_pass_mark");
  if (isNaN(rounding) || rounding < 0 || rounding > 4 || !Number.isInteger(rounding)) return fail("bad_request", 400, "invalid_rounding");
  if (body.grade_max !== undefined) values.grade_max = String(gradeMax);
  if (body.pass_mark !== undefined) values.pass_mark = String(passMark);
  if (body.rounding !== undefined) values.rounding = String(rounding);

  // current academic year must exist when provided (and belong to this school)
  if (body.current_academic_year_id !== undefined) {
    const yearId = body.current_academic_year_id === "" ? "" : String(body.current_academic_year_id);
    if (yearId && !get<{ id: number }>("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [Number(yearId), SID])) {
      return fail("not_found", 404, "year_not_found");
    }
    values.current_academic_year_id = yearId;
  }

  // notification preferences (stored as settings keys)
  for (const [k, v] of [
    ["notify_announcements", body.notify_announcements],
    ["notify_payments", body.notify_payments],
    ["notify_homework", body.notify_homework],
  ] as const) {
    if (v !== undefined) values[k] = v ? "1" : "0";
  }

  if (!Object.keys(values).length) return fail("bad_request", 400, "nothing_to_update");

  setSettings(values, SID);
  auditLog(user.id, "update", "settings", undefined, { fields: Object.keys(values) }, undefined, SID);
  const s = getSettings(SID) as unknown as Record<string, string>;
  const out: Record<string, string> = {};
  for (const k of PUBLIC_KEYS) out[k] = s[k] ?? "";
  return ok(out);
}

/** POST /api/settings — action=reset_demo: wipe all is_demo rows. Super_admin only. */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "settings.manage");
  if (denied) return denied;
  if (user.role !== "super_admin") return fail("forbidden", 403);

  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action !== "reset_demo") return fail("bad_request", 400, "unknown_action");

  const SID = schoolIdOf(user);
  resetDemo();
  auditLog(user.id, "reset_demo", "settings", undefined, {}, undefined, SID);
  return ok({ demo_mode: getSettings(SID).demo_mode === "1" });
}
