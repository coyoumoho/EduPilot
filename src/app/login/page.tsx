"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap, Languages, LogIn, Rocket } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/field";
import { apiFetch, getDeviceId, ApiError } from "@/lib/offline";

interface LoginResponse {
  role: string;
  full_name: string;
  redirect: string;
  /** true when the account was created with a temporary password — the user is sent to /change-password first */
  must_change_password?: boolean;
}

export default function LoginPage() {
  const { t, lang, setLang } = useLang();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ setup_complete: boolean; school_name: { ar: string; fr: string; en: string } } | null>(null);

  useEffect(() => {
    // Upgrade 0006 — the entitlement layer redirects here with ?revoked=1
    // after the backend reported the account revoked by the Super Admin.
    if (new URLSearchParams(window.location.search).get("revoked") === "1") {
      setError(t("auth.revoked"));
    }
    fetch("/api/setup/status")
      .then((r) => r.json())
      .then((j) => j.ok && setStatus(j.data))
      .catch(() => {});
  }, [t]);

  const schoolName = status ? status.school_name[lang] || status.school_name.ar : t("app.name");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const data = await apiFetch<LoginResponse>("/api/auth/login", {
        method: "POST",
        // deviceId (0006): the entitlement the backend issues is bound to this
        // device, so its encrypted cache validates on later offline launches.
        body: { username, password, deviceId: getDeviceId() },
        offline: false, // login must be online — no offline queue for auth
      });
      window.location.href = data.redirect; // full navigation so server layouts see the fresh session cookie
    } catch (err) {
      // clear error states (0006): invalid credentials, internet required
      // for the first activation on this device, access revoked by the
      // Super Admin, suspended school, too many attempts.
      const code = err instanceof ApiError ? err.code : "";
      const messages: Record<string, string> = {
        internet_required: t("auth.internetRequired"),
        account_revoked: t("auth.revoked"),
        account_suspended: t("auth.revoked"),
        account_disabled: t("auth.revoked"),
        school_suspended: t("auth.schoolSuspended"),
        too_many_attempts: t("auth.tooManyAttempts"),
        account_pending_activation: t("auth.invalid"),
        demo_disabled: t("auth.invalid"),
      };
      setError(messages[code] ?? t("auth.invalid"));
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      {/* Brand panel */}
      <div className="hidden lg:flex flex-col justify-between bg-navy-950 text-white p-12">
        <div className="flex items-center gap-3">
          <div className="size-11 rounded-xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center">
            <GraduationCap className="size-6 text-teal-300" />
          </div>
          <div>
            <p className="font-semibold text-lg leading-tight">{t("app.name")}</p>
            <p className="text-navy-300 text-xs">{t("app.tagline")}</p>
          </div>
        </div>
        <div className="max-w-md">
          <h1 className="text-3xl font-semibold leading-snug font-display">{schoolName}</h1>
          <p className="mt-3 text-navy-300 text-sm leading-relaxed">
            {t("app.tagline")} — {t("setup.welcomeBody")}
          </p>
        </div>
        <p className="text-navy-400 text-xs">© {new Date().getFullYear()} EduPilot</p>
      </div>

      {/* Form panel */}
      <div className="flex flex-col justify-center p-6 sm:p-12 bg-[var(--color-surface)]">
        <div className="w-full max-w-md mx-auto">
          <div className="flex items-center justify-between mb-8">
            <div className="flex lg:hidden items-center gap-2 text-navy-900">
              <div className="size-9 rounded-xl bg-navy-900 text-white flex items-center justify-center">
                <GraduationCap className="size-5" />
              </div>
              <span className="font-semibold">{t("app.name")}</span>
            </div>
            <div className="flex items-center gap-1 ms-auto">
              <Languages className="size-4 text-navy-300" />
              {(["ar", "fr", "en"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium uppercase transition-colors ${
                    lang === l ? "bg-navy-900 text-white" : "text-navy-500 hover:bg-navy-100"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>

          <h2 className="text-xl font-semibold text-navy-900">{t("auth.loginTitle")}</h2>

          {status && !status.setup_complete && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-xs text-amber-800 leading-relaxed">{t("auth.setupNeeded")}</p>
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => router.push("/setup")}>
                <Rocket className="size-3.5" /> {t("setup.title")}
              </Button>
            </div>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4">
            <Field label={t("auth.username")} required>
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required dir="ltr" />
            </Field>
            <Field label={t("auth.password")} required>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required dir="ltr" />
            </Field>
            {error && <p className="text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{error}</p>}
            <Button type="submit" className="w-full" size="lg" loading={loading}>
              <LogIn className="size-4" /> {t("auth.login")}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}
