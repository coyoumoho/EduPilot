"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GraduationCap, KeyRound, ShieldCheck } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

/**
 * Public account activation page (Phase 4): opened from a setup link or a
 * QR activation card. The user sets their own password — the temporary
 * secret is never displayed anywhere and single-use tokens die after use.
 */
function ActivateForm() {
  const { t, lang, setLang } = useLang();
  const params = useSearchParams();
  const token = params.get("token") ?? params.get("code") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 6) { setError(t("users.weakPassword")); return; }
    if (password !== confirm) { setError(t("auth.passwordsDontMatch")); return; }
    setLoading(true);
    try {
      const res = await fetch("/api/auth/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const json = (await res.json()) as { ok: boolean; data?: { username: string }; code?: string };
      if (json.ok) setDone(json.data?.username ?? "");
      else {
        // dynamic code -> translate when a message exists, else the generic invalid-link message
        const dyn = t(`activate.${json.code ?? "invalid_token"}`);
        setError(dyn !== `activate.${json.code ?? "invalid_token"}` ? dyn : t("activate.invalid_token"));
      }
    } catch {
      setError(t("common.error"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid place-items-center bg-navy-50 p-6" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="w-full max-w-md bg-white rounded-2xl border border-navy-200 shadow-sm p-8">
        <div className="flex items-center justify-center gap-3 mb-6">
          <div className="size-11 rounded-xl bg-teal-500/15 border border-teal-500/30 grid place-items-center">
            <GraduationCap className="size-6 text-teal-600" />
          </div>
          <div className="text-start">
            <p className="font-bold text-navy-900 text-lg">{t("app.name")}</p>
            <p className="text-xs text-navy-500">{t("app.tagline")}</p>
          </div>
          <button
            onClick={() => setLang(lang === "ar" ? "en" : lang === "en" ? "fr" : "ar")}
            className="ms-auto text-[11px] px-2.5 h-7 rounded-full border border-navy-200 text-navy-600 hover:bg-navy-50"
          >
            {lang.toUpperCase()}
          </button>
        </div>

        {done !== null ? (
          <div className="text-center py-6">
            <ShieldCheck className="size-12 text-emerald-500 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-navy-900 mb-2">{t("activate.successTitle")}</h2>
            <p className="text-sm text-navy-600 mb-1">{t("activate.successBody")}</p>
            {done && <p className="text-xs text-navy-400 font-mono mb-4">{done}</p>}
            <a href="/login" className="inline-flex items-center justify-center h-10 px-5 rounded-lg bg-navy-900 text-white text-sm font-medium">
              {t("activate.goLogin")}
            </a>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="flex items-center gap-2 text-navy-700 font-semibold text-sm">
              <KeyRound className="size-4 text-teal-600" /> {t("activate.title")}
            </div>
            <p className="text-xs text-navy-500">{t("activate.subtitle")}</p>
            <Field label={t("auth.newPassword")} required hint={t("users.weakPassword")}>
              <Input dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
            </Field>
            <Field label={t("auth.confirmPassword")} required>
              <Input dir="ltr" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
            {!token && <p className="text-xs text-amber-600">{t("activate.noToken")}</p>}
            {error && <p className="text-xs text-rose-600">{error}</p>}
            <Button type="submit" className="w-full" loading={loading} disabled={!token}>
              {t("activate.submit")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ActivatePage() {
  return (
    <Suspense>
      <ActivateForm />
    </Suspense>
  );
}
