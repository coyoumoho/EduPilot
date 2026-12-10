"use client";

import { useEffect, useState } from "react";
import { KeyRound, ShieldCheck, UserRound } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { apiGet, apiFetch } from "@/lib/offline";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ProfileData {
  user: {
    username: string;
    role: string;
    full_name: string;
    email: string | null;
    phone: string | null;
  };
  linked: { type: "teacher" | "parent"; first_name: string; last_name: string } | null;
  lastLogin: string | null;
  sessions: { token: string; created_at: string; expires_at: string }[];
}

function roleKey(role?: string): string {
  switch (role) {
    case "super_admin": return "users.roleSuperAdmin";
    case "admin": return "users.roleAdmin";
    case "teacher": return "users.roleTeacher";
    default: return "users.roleParent";
  }
}

export default function ProfileView() {
  const { t, fmtDate } = useLang();
  const runAction = useAction();
  const [data, setData] = useState<ProfileData | null>(null);
  const [edit, setEdit] = useState({ full_name: "", email: "", phone: "" });
  const [editErrors, setEditErrors] = useState<{ full_name?: string; email?: string }>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwError, setPwError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiGet<ProfileData>("/api/profile").then((d) => {
      if (!d) return;
      setData(d);
      setEdit({
        full_name: d.user.full_name ?? "",
        email: d.user.email ?? "",
        phone: d.user.phone ?? "",
      });
    });
  }, []);

  async function saveProfile() {
    const name = edit.full_name.trim();
    const email = edit.email.trim();
    const errs: { full_name?: string; email?: string } = {};
    if (!name) errs.full_name = t("common.required");
    if (email && !EMAIL_RE.test(email)) errs.email = t("prof.invalidEmail");
    setEditErrors(errs);
    if (Object.keys(errs).length) return;

    setSavingProfile(true);
    const done = await runAction(
      () => apiFetch("/api/profile", {
        method: "PATCH",
        body: { full_name: name, email: edit.email, phone: edit.phone },
      }),
      { success: t("common.saved") }
    );
    if (done) {
      // reflect the saved values immediately (also true when queued offline)
      setData((d) =>
        d ? { ...d, user: { ...d.user, full_name: name, email: email || null, phone: edit.phone.trim() || null } } : d
      );
    }
    setSavingProfile(false);
  }

  async function changePassword() {
    if (pw.next !== pw.confirm) {
      setPwError(t("auth.passwordMismatch"));
      return;
    }
    setPwError("");
    setSaving(true);
    const okDone = await runAction(
      () => apiFetch("/api/profile", { method: "POST", body: { current_password: pw.current, new_password: pw.next } }),
      { success: t("auth.passwordChanged") }
    );
    if (okDone) setPw({ current: "", next: "", confirm: "" });
    setSaving(false);
  }

  const roleLabel = data ? t(roleKey(data.user.role)) : "";

  return (
    <div className="max-w-2xl">
      <PageHeader title={t("prof.title")} />
      <div className="grid gap-4">
        <Card>
          <CardHeader title={t("nav.profile")} actions={<Badge tone="navy">{roleLabel}</Badge>} />
          <CardBody className="space-y-3 text-sm">
            <div className="flex justify-between"><span className="text-navy-400">{t("common.fullName")}</span><span className="font-medium">{data?.user.full_name}</span></div>
            <div className="flex justify-between"><span className="text-navy-400">{t("auth.username")}</span><span className="font-mono text-xs" dir="ltr">{data?.user.username}</span></div>
            <div className="flex justify-between"><span className="text-navy-400">{t("common.email")}</span><span dir="ltr">{data?.user.email ?? "—"}</span></div>
            <div className="flex justify-between"><span className="text-navy-400">{t("common.phone")}</span><span dir="ltr">{data?.user.phone ?? "—"}</span></div>
            {data?.linked && (
              <div className="flex justify-between">
                <span className="text-navy-400">{t(data.linked.type === "teacher" ? "nav.teachers" : "nav.parents")}</span>
                <span>{data.linked.first_name} {data.linked.last_name}</span>
              </div>
            )}
            <div className="flex justify-between"><span className="text-navy-400">{t("prof.lastLogin")}</span><span>{fmtDate(data?.lastLogin)}</span></div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title={t("prof.editProfile")}
            subtitle={t("prof.editProfileHint")}
            actions={<UserRound className="size-4 text-teal-600" />}
          />
          <CardBody className="space-y-4">
            <Field label={t("common.fullName")} required error={editErrors.full_name}>
              <Input value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} />
            </Field>
            <Field label={t("common.email")} error={editErrors.email}>
              <Input type="email" dir="ltr" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
            </Field>
            <Field label={t("common.phone")}>
              <Input dir="ltr" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
            </Field>
            <Button onClick={saveProfile} loading={savingProfile}>
              {t("common.save")}
            </Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t("prof.changePassword")} subtitle={t("users.neverStored")} />
          <CardBody className="space-y-4">
            <Field label={t("auth.currentPassword")} required>
              <Input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} dir="ltr" />
            </Field>
            <Field label={t("auth.newPassword")} required>
              <Input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} dir="ltr" />
            </Field>
            <Field label={t("auth.confirmPassword")} required error={pwError || undefined}>
              <Input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} dir="ltr" />
            </Field>
            <Button onClick={changePassword} loading={saving}>
              <KeyRound className="size-4" /> {t("prof.changePassword")}
            </Button>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t("prof.sessions")} actions={<ShieldCheck className="size-4 text-teal-600" />} />
          <CardBody>
            {(data?.sessions ?? []).map((s, i) => (
              <div key={i} className="flex items-center justify-between py-2 border-b border-[var(--color-line)] last:border-0 text-xs">
                <span className="font-mono text-navy-500" dir="ltr">{s.token}</span>
                <span className="text-navy-400">{fmtDate(s.created_at)}</span>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
