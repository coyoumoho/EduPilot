import { NextResponse } from "next/server";
import { getSettings } from "@/lib/settings";

/**
 * Setup status — drives the login page's "open setup wizard" hint and the
 * school-name banner. Demo flags were removed (Super Admin exclusive
 * authorization): the response no longer carries demo_mode / demo_data_present.
 */
export async function GET() {
  const s = getSettings();
  return NextResponse.json({
    ok: true,
    data: {
      setup_complete: s.setup_complete === "1",
      school_name: { ar: s.school_name_ar, fr: s.school_name_fr, en: s.school_name_en },
      default_lang: s.default_lang,
    },
  });
}
