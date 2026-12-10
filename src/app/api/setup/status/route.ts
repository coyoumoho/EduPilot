import { NextResponse } from "next/server";
import { getSettings } from "@/lib/settings";
import { isDemoDataPresent } from "@/lib/seed";

export async function GET() {
  const s = getSettings();
  return NextResponse.json({
    ok: true,
    data: {
      setup_complete: s.setup_complete === "1",
      demo_mode: s.demo_mode === "1",
      demo_data_present: isDemoDataPresent(),
      school_name: { ar: s.school_name_ar, fr: s.school_name_fr, en: s.school_name_en },
      default_lang: s.default_lang,
    },
  });
}
