"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch, apiGet } from "@/lib/offline";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, FormRow } from "@/components/ui/field";

interface ProfileInfo {
  user: { username: string; role: string; full_name: string; email: string | null; phone: string | null };
  lastLogin: string | null;
  sessions: { token: string; created_at: string; expires_at: string }[];
}

/**
 * Super Admin change-password form (upgrade 0005). Accessible only inside the
 * owner portal (platform Super Admin session required by the layout). The
 * current password must be typed and is verified server-side by POST
 * /api/profile; the change is recorded in the audit log.
 */
export default function SecurityClient() {
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const [profile, setProfile] = useState<ProfileInfo | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const data = await apiGet<ProfileInfo>("/api/profile");
    setProfile(data ?? null);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (next.length < 6) { setError(t("users.weakPassword")); return; }
    if (next !== confirm) { setError(t("auth.passwordMismatch")); return; }
    setSaving(true);
    try {
      await apiFetch("/api/profile", {
        method: "POST",
        body: { current_password: current, new_password: next },
        offline: false,
      });
      toast("success", t("security.changed"));
      setCurrent(""); setNext(""); setConfirm("");
      void load();
    } catch (err) {
      const e = err as { code?: string };
      setError(e.code === "invalid_credentials" ? t("forceChange.wrongCurrent") : e.code === "weak_password" ? t("users.weakPassword") : t("common.error"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader title={t("owner.security")} subtitle={t("security.title")} />

      <div className="grid lg:grid-cols-2 gap-4">
        {/* account card */}
        <Card>
          <h3 className="font-semibold text-navy-900 text-sm mb-3 flex items-center gap-2">
            <ShieldCheck className="size-4 text-teal-600" /> {t("security.account")}
          </h3>
          {profile ? (
            <div className="space-y-2 text-sm">
              <p className="flex items-center gap-2">
                <Badge tone="navy">{t(`users.role_${profile.user.role}`)}</Badge>
              </p>
              <p className="text-navy-800 font-medium">{profile.user.full_name}</p>
              <p className="font-mono text-xs text-navy-500" dir="ltr">{profile.user.email ?? profile.user.username}</p>
              <p className="font-mono text-xs text-navy-400" dir="ltr">{profile.user.username}</p>
              <p className="text-xs text-navy-500">
                {t("users.lastLogin")}: {profile.lastLogin ? fmtDate(profile.lastLogin) : "—"}
              </p>
              <p className="text-xs text-navy-400">{t("security.sessions")}: {profile.sessions.length}</p>
            </div>
          ) : (
            <p className="text-xs text-navy-400">{t("common.loading")}</p>
          )}
          <p className="text-[11px] text-navy-400 mt-4 leading-relaxed border-t border-navy-100 pt-3">
            {t("security.note")}
          </p>
        </Card>

        {/* change password card */}
        <Card>
          <h3 className="font-semibold text-navy-900 text-sm mb-3 flex items-center gap-2">
            <KeyRound className="size-4 text-amber-600" /> {t("auth.changePassword")}
          </h3>
          <form onSubmit={submit} className="space-y-4">
            <FormRow>
              <Field label={t("security.currentPassword")} required>
                <Input dir="ltr" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
              </Field>
              <Field label={t("auth.newPassword")} required hint={t("users.weakPassword")}>
                <Input dir="ltr" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
              </Field>
              <Field label={t("auth.confirmPassword")} required>
                <Input dir="ltr" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
              </Field>
            </FormRow>
            {error && <p className="text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{error}</p>}
            <Button type="submit" loading={saving}>
              <KeyRound className="size-4" /> {t("auth.changePassword")}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
