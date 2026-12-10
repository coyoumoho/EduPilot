"use client";

import { useState } from "react";
import { GraduationCap, KeyRound, ShieldCheck } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

/**
 * Forced password-change form (Phase 2). Verifies the current (temporary)
 * password server-side through POST /api/profile, which also clears the
 * must_change_password flag. The temporary secret is never shown again —
 * the user must type it from the admin's one-time handover.
 */
export function ChangePasswordClient({ fullName, username, role }: { fullName: string; username: string; role: string }) {
  const { t, lang, setLang } = useLang();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function portalPath(): string {
    if (role === "teacher") return "/teacher/dashboard";
    if (role === "parent") return "/parent/dashboard";
    if (role === "super_admin") return "/owner/dashboard";
    return "/admin/dashboard";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (next.length < 6) { setError(t("users.weakPassword")); return; }
    if (next !== confirm) { setError(t("auth.passwordMismatch")); return; }
    setLoading(true);
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      const json = (await res.json()) as { ok: boolean; code?: string };
      if (json.ok) {
        // password changed — the flag is cleared server-side, go to the portal
        window.location.href = portalPath();
        return;
      }
      if (json.code === "invalid_credentials") setError(t("forceChange.wrongCurrent"));
      else if (json.code === "weak_password") setError(t("users.weakPassword"));
      else setError(t("common.error"));
    } catch {
      setError(t("common.error"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid place-items-center bg-navy-50 p-6" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="w-full max-w-md bg-white rounded-2xl border border-navy-200 shadow-sm p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="size-11 rounded-xl bg-amber-500/15 border border-amber-500/30 grid place-items-center">
            <KeyRound className="size-6 text-amber-600" />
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

        <div className="flex items-center gap-2 text-navy-700 font-semibold text-sm">
          <ShieldCheck className="size-4 text-teal-600" /> {t("forceChange.title")}
        </div>
        <p className="text-xs text-navy-500 mt-2 leading-relaxed">{t("forceChange.body")}</p>
        <p className="text-[11px] text-navy-400 mt-1 font-mono">
          {fullName} · {username}
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <Field label={t("auth.currentPassword")} required>
            <Input
              dir="ltr"
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoFocus
              autoComplete="current-password"
              required
            />
          </Field>
          <Field label={t("auth.newPassword")} required hint={t("users.weakPassword")}>
            <Input
              dir="ltr"
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          <Field label={t("auth.confirmPassword")} required>
            <Input
              dir="ltr"
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              required
            />
          </Field>
          {error && <p className="text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{error}</p>}
          <Button type="submit" className="w-full" loading={loading}>
            <KeyRound className="size-4" /> {t("auth.changePassword")}
          </Button>
        </form>
      </div>
    </div>
  );
}
