"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, School as SchoolIcon, TrendingUp, Users, UserCog, UserRound, AlertTriangle, CalendarClock } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";
import { PageHeader, StatCard } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";

interface SchoolRow {
  id: number;
  code: string;
  name_en: string;
  status: string;
  subscription_status: string;
  effective_subscription: string;
  setup_fee: number;
  annual_fee: number;
  plan_code: string | null;
  license_no: string | null;
  license_state: string;
  expires_at: string | null;
  teachers: number;
  parents: number;
  students: number;
  admins: number;
}

interface Totals {
  schools: number;
  active_subscriptions: number;
  suspended_subscriptions: number;
  active_licenses: number;
  expiring_soon: number;
  teachers: number;
  parents: number;
  students: number;
}

const LICENSE_TONES: Record<string, "green" | "amber" | "red" | "gray" | "violet"> = {
  active: "green",
  trial: "violet",
  grace: "amber",
  expired: "red",
  suspended: "gray",
};

/** Effective-subscription badge tones (upgrade 0005). */
const SUB_TONES: Record<string, "green" | "amber" | "red" | "gray" | "violet"> = {
  active: "green",
  trial: "violet",
  grace: "amber",
  inactive: "gray",
  expired: "red",
  suspended: "red",
};

export default function OwnerDashboardClient() {
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const [rows, setRows] = useState<SchoolRow[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [created, setCreated] = useState<{ code: string; licenseNo: string; admin?: { username: string } | null } | null>(null);
  const [form, setForm] = useState({
    name_en: "", name_ar: "", name_fr: "", address: "", phone: "", email: "",
    plan_code: "PROFESSIONAL", trial: "no", admin_username: "", admin_full_name: "", admin_password: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ rows: SchoolRow[]; totals: Totals }>("/api/schools");
    setRows(data?.rows ?? []);
    setTotals(data?.totals ?? null);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createSchool() {
    if (!form.name_en.trim() || !form.admin_username.trim() || !form.admin_full_name.trim()) {
      setFormError(t("common.validation"));
      return;
    }
    if (form.admin_password && form.admin_password.length < 6) {
      setFormError(t("users.weakPassword"));
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const res = await apiFetch<{ schoolId: number; code: string; licenseNo: string; admin: { username: string } | null }>("/api/schools", {
        method: "POST",
        body: {
          name_en: form.name_en, name_ar: form.name_ar || undefined, name_fr: form.name_fr || undefined,
          address: form.address || undefined, phone: form.phone || undefined, email: form.email || undefined,
          plan_code: form.plan_code, trial: form.trial === "yes",
          admin_username: form.admin_username, admin_full_name: form.admin_full_name,
          admin_password: form.admin_password || undefined,
        },
      });
      setCreated({ code: res.code, licenseNo: res.licenseNo, admin: res.admin });
      setCreateOpen(false);
      void load();
    } catch (err) {
      const e = err as ApiError;
      setFormError(e.code === "users.usernameExists" ? t("users.usernameExists") : t("common.error"));
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<SchoolRow>[] = [
    { key: "code", header: t("schools.id"), render: (r) => <span className="font-mono text-xs text-navy-700">{r.code}</span>, sortValue: (r) => r.code },
    { key: "name", header: t("common.name"), render: (r) => <span className="text-xs font-medium text-navy-900">{r.name_en}</span>, sortValue: (r) => r.name_en },
    { key: "plan", header: t("schools.plan"), render: (r) => r.plan_code ? <Badge tone="navy">{r.plan_code}</Badge> : <span className="text-xs text-navy-400">—</span>, sortValue: (r) => r.plan_code ?? "" },
    { key: "subscription", header: t("subscription.status"), render: (r) => (
      <span className="flex items-center gap-1.5">
        <Badge tone={SUB_TONES[r.effective_subscription] ?? "gray"}>{t(`subscription.state_${r.effective_subscription}`)}</Badge>
        {r.subscription_status !== r.effective_subscription && (
          <span className="text-[10px] text-navy-400">({t(`subscription.state_${r.subscription_status}`)})</span>
        )}
      </span>
    ), sortValue: (r) => r.effective_subscription },
    { key: "license", header: t("schools.licenseState"), render: (r) => <Badge tone={LICENSE_TONES[r.license_state] ?? "gray"}>{t(`license.state_${r.license_state}`)}</Badge>, sortValue: (r) => r.license_state },
    { key: "fees", header: `${t("subscription.setupFee")} + ${t("subscription.annualFee")}`, render: (r) => (
      <span className="text-xs text-navy-600" dir="ltr" title={`${r.setup_fee} MAD setup + ${r.annual_fee} MAD/year`}>{r.setup_fee} + {r.annual_fee} MAD</span>
    ), sortValue: (r) => r.setup_fee + r.annual_fee },
    { key: "expires", header: t("schools.expiresAt"), render: (r) => <span className="text-xs text-navy-500">{r.expires_at ? fmtDate(r.expires_at) : "—"}</span>, sortValue: (r) => r.expires_at ?? "" },
    { key: "users", header: t("schools.userCounts"), render: (r) => (
      <span className="text-xs text-navy-600" dir="ltr">{r.admins}A · {r.teachers}T · {r.parents}P · {r.students}S</span>
    ), sortValue: (r) => r.teachers },
    { key: "actions", header: t("common.actions"), render: (r) => (
      <a href={`/owner/schools/${r.id}`} className="text-xs font-medium text-teal-700 hover:underline">{t("common.manage")}</a>
    ) },
  ];

  return (
    <div>
      <PageHeader
        title={t("owner.title")}
        subtitle={t("owner.subtitle", { n: rows.length })}
        actions={
          <Button size="md" onClick={() => { setForm({ ...form, name_en: "", admin_username: "" }); setCreated(null); setFormError(""); setCreateOpen(true); }}>
            <Plus className="size-3.5" /> {t("schools.add")}
          </Button>
        }
      />

      {totals && (
        <div className="grid grid-cols-2 lg:grid-cols-7 gap-3 mb-4">
          <StatCard icon={<SchoolIcon className="size-4" />} label={t("schools.total")} value={totals.schools} tone="navy" />
          <StatCard icon={<Badge2 /> } label={t("schools.activeSubscriptions")} value={totals.active_subscriptions} tone="green" />
          <StatCard icon={<AlertTriangle className="size-4" />} label={t("schools.suspendedSubscriptions")} value={totals.suspended_subscriptions} tone="red" />
          <StatCard icon={<CalendarClock className="size-4" />} label={t("schools.expiringSoon")} value={totals.expiring_soon} tone="amber" />
          <StatCard icon={<UserCog className="size-4" />} label={t("nav.teachers")} value={totals.teachers} tone="teal" />
          <StatCard icon={<UserRound className="size-4" />} label={t("nav.parents")} value={totals.parents} tone="navy" />
          <StatCard icon={<Users className="size-4" />} label={t("nav.students")} value={totals.students} tone="amber" />
        </div>
      )}

      <Card>
        <DataTable rows={rows} columns={columns} loading={loading} emptyMessage={t("schools.none")} />
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("schools.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={createSchool} loading={saving}>{t("common.create")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("schools.nameEn")} required><Input dir="ltr" value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} /></Field>
          <Field label={t("schools.nameAr")}><Input value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} /></Field>
          <Field label={t("schools.nameFr")}><Input dir="ltr" value={form.name_fr} onChange={(e) => setForm({ ...form, name_fr: e.target.value })} /></Field>
          <Field label={t("common.phone")}><Input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label={t("common.email")}><Input dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label={t("schools.plan")} required>
            <Select value={form.plan_code} onChange={(e) => setForm({ ...form, plan_code: e.target.value })}>
              <option value="STARTER">STARTER</option>
              <option value="STANDARD">STANDARD</option>
              <option value="PROFESSIONAL">PROFESSIONAL</option>
            </Select>
          </Field>
          <Field label={t("schools.trial")}>
            <Select value={form.trial} onChange={(e) => setForm({ ...form, trial: e.target.value })}>
              <option value="no">{t("common.no")}</option>
              <option value="yes">{t("common.yes")}</option>
            </Select>
          </Field>
          <Field label={t("schools.firstAdminUsername")} required hint={t("activation.firstAdminHint")}>
            <Input dir="ltr" value={form.admin_username} onChange={(e) => setForm({ ...form, admin_username: e.target.value })} />
          </Field>
          <Field label={t("schools.firstAdminName")} required>
            <Input value={form.admin_full_name} onChange={(e) => setForm({ ...form, admin_full_name: e.target.value })} />
          </Field>
          <Field label={t("schools.firstAdminPassword")} hint={t("schools.autoGenerateHint")}>
            <Input dir="ltr" type="password" value={form.admin_password} onChange={(e) => setForm({ ...form, admin_password: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      {created && (
        <Modal open onClose={() => setCreated(null)} title={t("schools.created")}>
          <div className="space-y-2 text-sm text-navy-700">
            <p>{t("schools.code")}: <span className="font-mono">{created.code}</span></p>
            <p>{t("schools.licenseNo")}: <span className="font-mono">{created.licenseNo}</span></p>
            {created.admin && <p>{t("schools.adminAccount")}: <span className="font-mono">{created.admin.username}</span></p>}
            <p className="text-xs text-navy-500">{t("schools.tempPasswordShownOnce")}</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Badge2() {
  return <TrendingUp className="size-4" />;
}
