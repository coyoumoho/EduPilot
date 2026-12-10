import { ar } from "./dictionaries/ar";
import { fr } from "./dictionaries/fr";
import { en } from "./dictionaries/en";
import { finance } from "./modules/finance";
import { teacher } from "./modules/teacher";
import { parent } from "./modules/parent";
import { people } from "./modules/people";
import { academics } from "./modules/academics";
import { upgrade } from "./modules/upgrade";

export type Lang = "ar" | "fr" | "en";
export const LANGS: Lang[] = ["ar", "fr", "en"];
export const LANG_COOKIE = "edupilot_lang";

export type Dictionary = Record<string, string>;

const DICTS: Record<Lang, Dictionary> = {
  ar: { ...ar, ...finance.ar, ...teacher.ar, ...parent.ar, ...people.ar, ...academics.ar, ...upgrade.ar },
  fr: { ...fr, ...finance.fr, ...teacher.fr, ...parent.fr, ...people.fr, ...academics.fr, ...upgrade.fr },
  en: { ...en, ...finance.en, ...teacher.en, ...parent.en, ...people.en, ...academics.en, ...upgrade.en },
};

export function getDict(lang: string | undefined | null): Dictionary {
  const l = (LANGS.includes(lang as Lang) ? lang : "ar") as Lang;
  return DICTS[l];
}

export function getLang(lang: string | undefined | null): Lang {
  return (LANGS.includes(lang as Lang) ? lang : "ar") as Lang;
}

export function isRtl(lang: string | undefined | null): boolean {
  return getLang(lang) === "ar";
}

export function localeOf(lang: Lang): string {
  // Western (latn) digits are standard in Morocco, including in Arabic text.
  return lang === "ar" ? "ar-MA-u-nu-latn" : lang === "fr" ? "fr-MA" : "en-GB";
}

/** Translate with {placeholder} interpolation. */
export function translate(dict: Dictionary, key: string, vars?: Record<string, string | number>): string {
  let text: string = dict[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}

export function weekdayNames(lang: Lang, startMonday = true): string[] {
  const fmt = new Intl.DateTimeFormat(localeOf(lang), { weekday: "long" });
  const names: string[] = [];
  const order = startMonday ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
  for (const d of order) {
    const date = new Date(2024, 0, 7 + d); // 2024-01-07 was a Sunday
    names.push(fmt.format(date));
  }
  return names;
}
