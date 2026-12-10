import { get, run, all } from "./db";

/**
 * School settings are key/value rows in `settings`, SCOPED BY SCHOOL:
 * every school owns its own name, currency, grading rules, timezone and
 * current academic year (uniqueness is (school_id, key)).
 *
 * All functions take an optional schoolId that callers pass from the
 * authenticated session (schoolIdOf(user)). The default 1 preserves the
 * pre-multitenant behavior for bootstrap/setup code that runs before any
 * session exists (seed, setup, scheduler).
 */

export interface SchoolSettings {
  school_name_en: string;
  school_name_fr: string;
  school_name_ar: string;
  address: string;
  phone: string;
  email: string;
  logo: string; // emoji-free: URL or data-URL, optional
  currency: string; // ISO code, default MAD
  currency_symbol: string;
  default_lang: "ar" | "fr" | "en";
  tz: string; // IANA timezone, default Africa/Casablanca
  current_academic_year_id: string;
  setup_complete: "0" | "1";
  demo_mode: "0" | "1";
  grade_max: string; // max scale, default 20
  pass_mark: string; // default 10
  rounding: string; // decimals, default 2
}

const DEFAULTS: SchoolSettings = {
  school_name_en: "EduPilot School",
  school_name_fr: "École EduPilot",
  school_name_ar: "مدرسة إيدوبايلوت",
  address: "",
  phone: "",
  email: "",
  logo: "",
  currency: "MAD",
  currency_symbol: "DH",
  default_lang: "ar",
  tz: "Africa/Casablanca",
  current_academic_year_id: "",
  setup_complete: "0",
  demo_mode: "0",
  grade_max: "20",
  pass_mark: "10",
  rounding: "2",
};

/** Bootstrap school (pre-session code: seed, setup, scheduler). */
export const DEFAULT_SCHOOL_ID = 1;

export function getSettings(schoolId: number = DEFAULT_SCHOOL_ID): SchoolSettings {
  const rows = all<{ key: string; value: string | null }>(
    "SELECT key, value FROM settings WHERE school_id = ?",
    [schoolId]
  );
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value ?? ""]));
  return { ...DEFAULTS, ...map } as SchoolSettings;
}

export function setSetting(key: string, value: string, schoolId: number = DEFAULT_SCHOOL_ID): void {
  run(
    "INSERT INTO settings (school_id, key, value) VALUES (?,?,?) ON CONFLICT(school_id, key) DO UPDATE SET value = excluded.value",
    [schoolId, key, value]
  );
}

export function setSettings(values: Record<string, string>, schoolId: number = DEFAULT_SCHOOL_ID): void {
  for (const [k, v] of Object.entries(values)) setSetting(k, v, schoolId);
}

/** The school's current academic year — validated to BELONG to that school. */
export function currentAcademicYearId(schoolId: number = DEFAULT_SCHOOL_ID): number | null {
  const s = getSettings(schoolId);
  if (s.current_academic_year_id) {
    const yearId = Number(s.current_academic_year_id);
    const own = get<{ id: number }>("SELECT id FROM academic_years WHERE id = ? AND school_id = ?", [yearId, schoolId]);
    if (own) return own.id;
  }
  const row = get<{ id: number }>(
    "SELECT id FROM academic_years WHERE school_id = ? ORDER BY is_current DESC, id DESC LIMIT 1",
    [schoolId]
  );
  return row?.id ?? null;
}

/** "Today" in the school's timezone as YYYY-MM-DD. */
export function schoolToday(schoolId: number = DEFAULT_SCHOOL_ID): string {
  const tz = getSettings(schoolId).tz || "Africa/Casablanca";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function schoolNowISO(): string {
  return new Date().toISOString();
}

export function isSetupComplete(schoolId: number = DEFAULT_SCHOOL_ID): boolean {
  return getSettings(schoolId).setup_complete === "1";
}
