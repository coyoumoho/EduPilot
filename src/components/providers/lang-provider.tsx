"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Dictionary, Lang } from "@/lib/i18n";

export interface LangContextValue {
  lang: Lang;
  dir: "rtl" | "ltr";
  t: (key: string, vars?: Record<string, string | number>) => string;
  fmtDate: (iso: string | null | undefined, style?: "short" | "long" | "weekday") => string;
  fmtNumber: (n: number | null | undefined, decimals?: number) => string;
  fmtMoney: (n: number | null | undefined) => string;
  setLang: (l: Lang) => void;
  weekdayNames: (startMonday?: boolean) => string[];
  monthNames: () => string[];
}

const LangContext = createContext<LangContextValue | null>(null);

const LOCALES: Record<Lang, string> = {
  ar: "ar-MA-u-nu-latn",
  fr: "fr-MA",
  en: "en-GB",
};

export function LangProvider({
  lang: initialLang,
  dictionary,
  currency,
  currencySymbol,
  children,
}: {
  lang: Lang;
  dictionary: Dictionary;
  currency: string;
  currencySymbol: string;
  children: ReactNode;
}) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const router = useRouter();

  const setLang = useCallback(
    (l: Lang) => {
      document.cookie = `edupilot_lang=${l}; path=/; max-age=31536000; samesite=lax`;
      try {
        localStorage.setItem("edupilot_lang", l);
      } catch {}
      setLangState(l);
      router.refresh(); // re-render server components with new language
    },
    [router]
  );

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [lang]);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const dict = dictionary as unknown as Record<string, string>;
      let text = dict[key] ?? key;
      if (vars) for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v));
      return text;
    },
    [dictionary]
  );

  const fmtDate = useCallback(
    (iso: string | null | undefined, style: "short" | "long" | "weekday" = "short") => {
      if (!iso) return "—";
      const d = new Date(String(iso).length <= 10 ? `${iso}T00:00:00` : iso);
      if (isNaN(d.getTime())) return String(iso);
      const opts: Intl.DateTimeFormatOptions =
        style === "long"
          ? { day: "numeric", month: "long", year: "numeric" }
          : style === "weekday"
            ? { weekday: "long", day: "numeric", month: "long" }
            : { day: "2-digit", month: "2-digit", year: "numeric" };
      return new Intl.DateTimeFormat(LOCALES[lang], opts).format(d);
    },
    [lang]
  );

  const fmtNumber = useCallback(
    (n: number | null | undefined, decimals = 0) => {
      if (n === null || n === undefined || isNaN(n as number)) return "—";
      return new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
    },
    [lang]
  );

  const fmtMoney = useCallback(
    (n: number | null | undefined) => {
      if (n === null || n === undefined || isNaN(n as number)) return "—";
      return `${new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)} ${currencySymbol || currency}`;
    },
    [lang, currency, currencySymbol]
  );

  const weekdayNames = useCallback((startMonday = true) => {
    const fmt = new Intl.DateTimeFormat(LOCALES[lang], { weekday: "long" });
    const order = startMonday ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
    return order.map((d) => fmt.format(new Date(2024, 0, 7 + d)));
  }, [lang]);

  const monthNames = useCallback(() => {
    const fmt = new Intl.DateTimeFormat(LOCALES[lang], { month: "long", year: "numeric" });
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => fmt.format(new Date(now.getFullYear(), i, 1)));
  }, [lang]);

  const value = useMemo<LangContextValue>(
    () => ({ lang, dir: lang === "ar" ? "rtl" : "ltr", t, fmtDate, fmtNumber, fmtMoney, setLang, weekdayNames, monthNames }),
    [lang, t, fmtDate, fmtNumber, fmtMoney, setLang, weekdayNames, monthNames]
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLang must be used inside LangProvider");
  return ctx;
}
