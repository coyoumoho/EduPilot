"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Save, RotateCcw, ScrollText, DownloadCloud } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader, Skeleton } from "@/components/ui/stat";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface SettingsValues {
  school_name_ar: string;
  school_name_fr: string;
  school_name_en: string;
  address: string;
  phone: string;
  email: string;
  logo: string;
  default_lang: string;
  currency: string;
  currency_symbol: string;
  tz: string;
  grade_max: string;
  pass_mark: string;
  rounding: string;
  current_academic_year_id: string;
  demo_mode: string;
  notify_announcements: string;
  notify_payments: string;
  notify_homework: string;
}

const TZ_OPTIONS = [
  "Africa/Casablanca", "Africa/Algiers", "Africa/Tunis", "Africa/Cairo",
  "Europe/Paris", "Europe/London", "Europe/Madrid", "Asia/Dubai", "Asia/Riyadh", "UTC",
];

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2.5 w-fit cursor-pointer"
    >
      <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${checked ? "bg-teal-600" : "bg-navy-200"}`}>
        <span className={`size-4 rounded-full bg-white shadow ms-0.5 transition-transform ${checked ? "translate-x-4" : ""}`} />
      </span>
      <span className="text-xs text-navy-700">{label}</span>
    </button>
  );
}

export default function SettingsClient() {
  const { t, lang, setLang } = useLang();
  const runAction = useAction();
  const router = useRouter();
  const [values, setValues] = useState<SettingsValues | null>(null);
  const [years, setYears] = useState<{ id: number; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    apiGet<SettingsValues>("/api/settings").then((d) => d && setValues(d));
    apiGet<{ years: { id: number; name: string }[] }>("/api/academics/options").then((d) => d && setYears(d.years ?? []));
  }, []);

  function set<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) {
    setValues((v) => (v ? { ...v, [key]: value } : v));
  }

  async function save() {
    if (!values) return;
    setSaving(true);
    const done = await runAction(
      () => apiFetch("/api/settings", {
        method: "PUT",
        body: {
          school_name_ar: values.school_name_ar, school_name_fr: values.school_name_fr, school_name_en: values.school_name_en,
          address: values.address, phone: values.phone, email: values.email, logo: values.logo,
          default_lang: values.default_lang, currency: values.currency, currency_symbol: values.currency_symbol, tz: values.tz,
          grade_max: values.grade_max, pass_mark: values.pass_mark, rounding: values.rounding,
          current_academic_year_id: values.current_academic_year_id,
          notify_announcements: values.notify_announcements === "1",
          notify_payments: values.notify_payments === "1",
          notify_homework: values.notify_homework === "1",
        },
      }),
      { success: t("set.saved") }
    );
    setSaving(false);
    if (done) {
      // apply the new default language to the current session as well
      const l = values.default_lang as "ar" | "fr" | "en";
      if (["ar", "fr", "en"].includes(l) && l !== lang) setLang(l);
      router.refresh();
    }
  }

  async function resetDemo() {
    setResetting(true);
    const done = await runAction(
      () => apiFetch("/api/settings", { method: "POST", body: { action: "reset_demo" } }),
      { success: t("set.demoResetDone") }
    );
    setResetting(false);
    setConfirmReset(false);
    if (done) {
      apiGet<SettingsValues>("/api/settings").then((d) => d && setValues(d));
      router.refresh();
    }
  }

  if (!values) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full rounded-2xl" />
        <Skeleton className="h-48 w-full rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t("set.title")}
        subtitle={t("app.name")}
        actions={
          <Button size="md" onClick={save} loading={saving}><Save className="size-3.5" /> {t("common.save")}</Button>
        }
      />

      <FormRow cols={2}>
        {/* school information */}
        <Card className="h-fit">
          <CardHeader title={t("set.schoolInfo")} subtitle={t("app.name")} />
          <CardBody className="space-y-3">
            <Field label={t("setup.schoolNameAr")}><Input dir="rtl" value={values.school_name_ar} onChange={(e) => set("school_name_ar", e.target.value)} /></Field>
            <Field label={t("setup.schoolNameFr")}><Input dir="ltr" value={values.school_name_fr} onChange={(e) => set("school_name_fr", e.target.value)} /></Field>
            <Field label={t("setup.schoolNameEn")}><Input dir="ltr" value={values.school_name_en} onChange={(e) => set("school_name_en", e.target.value)} /></Field>
            <Field label={t("common.address")}><Input value={values.address} onChange={(e) => set("address", e.target.value)} /></Field>
            <Field label={t("common.phone")}><Input dir="ltr" value={values.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label={t("common.email")}><Input dir="ltr" value={values.email} onChange={(e) => set("email", e.target.value)} /></Field>
            <Field label={t("set.logo")}><Input dir="ltr" value={values.logo} onChange={(e) => set("logo", e.target.value)} /></Field>
          </CardBody>
        </Card>

        <div className="space-y-4">
          {/* defaults */}
          <Card>
            <CardHeader title={t("set.defaults")} subtitle={t("setup.subtitle")} />
            <CardBody className="space-y-3">
              <Field label={t("set.defaultLang")} hint={t("set.langNote")}>
                <Select value={values.default_lang} onChange={(e) => set("default_lang", e.target.value)}>
                  <option value="ar">{t("common.arabic")}</option>
                  <option value="fr">{t("common.french")}</option>
                  <option value="en">{t("common.english")}</option>
                </Select>
              </Field>
              <FormRow>
                <Field label={t("set.currency")}><Input dir="ltr" value={values.currency} onChange={(e) => set("currency", e.target.value)} /></Field>
                <Field label={t("set.currencySymbol")}><Input dir="ltr" value={values.currency_symbol} onChange={(e) => set("currency_symbol", e.target.value)} /></Field>
              </FormRow>
              <Field label={t("set.timezone")}>
                <Select value={values.tz} onChange={(e) => set("tz", e.target.value)}>
                  {TZ_OPTIONS.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
                  {!TZ_OPTIONS.includes(values.tz) && values.tz && <option value={values.tz}>{values.tz}</option>}
                </Select>
              </Field>
            </CardBody>
          </Card>

          {/* grading rules */}
          <Card>
            <CardHeader title={t("set.grading")} />
            <CardBody>
              <FormRow cols={3}>
                <Field label={t("set.gradeMax")}><Input type="number" dir="ltr" min="1" value={values.grade_max} onChange={(e) => set("grade_max", e.target.value)} /></Field>
                <Field label={t("set.passMark")}><Input type="number" dir="ltr" min="0" value={values.pass_mark} onChange={(e) => set("pass_mark", e.target.value)} /></Field>
                <Field label={t("set.rounding")}><Input type="number" dir="ltr" min="0" max="4" value={values.rounding} onChange={(e) => set("rounding", e.target.value)} /></Field>
              </FormRow>
            </CardBody>
          </Card>

          {/* academic calendar */}
          <Card>
            <CardHeader title={t("set.academic")} />
            <CardBody>
              <Field label={t("set.currentYear")}>
                <Select value={values.current_academic_year_id} onChange={(e) => set("current_academic_year_id", e.target.value)}>
                  <option value="">{t("common.select")}</option>
                  {years.map((y) => <option key={y.id} value={String(y.id)}>{y.name}</option>)}
                </Select>
              </Field>
            </CardBody>
          </Card>
        </div>
      </FormRow>

      {/* notification preferences */}
      <Card>
        <CardHeader title={t("set.notificationsPrefs")} />
        <CardBody className="space-y-3">
          <Toggle checked={values.notify_announcements === "1"} onChange={(v) => set("notify_announcements", v ? "1" : "0")} label={t("set.notifyAnnouncements")} />
          <Toggle checked={values.notify_payments === "1"} onChange={(v) => set("notify_payments", v ? "1" : "0")} label={t("set.notifyPayments")} />
          <Toggle checked={values.notify_homework === "1"} onChange={(v) => set("notify_homework", v ? "1" : "0")} label={t("set.notifyHomework")} />
        </CardBody>
      </Card>

      {/* demo mode */}
      <Card>
        <CardHeader
          title={t("set.demoSection")}
          actions={<Badge tone={values.demo_mode === "1" ? "amber" : "gray"}>{values.demo_mode === "1" ? t("common.active") : t("common.inactive")}</Badge>}
        />
        <CardBody className="space-y-3">
          <p className="text-xs text-navy-600">
            {values.demo_mode === "1" ? t("set.demoActive") : t("set.noDemo")} {t("set.demoSeedNote")}
          </p>
          <Button variant="danger" size="md" onClick={() => setConfirmReset(true)}>
            <RotateCcw className="size-3.5" /> {t("set.resetDemo")}
          </Button>
        </CardBody>
      </Card>

      {/* system tools (audit / backup live in their own pages) */}
      <Card>
        <CardHeader title={t("set.systemTools")} />
        <CardBody className="flex flex-wrap gap-2">
          <Button variant="outline" size="md" onClick={() => router.push("/admin/audit")}>
            <ScrollText className="size-3.5" /> {t("audit.title")}
          </Button>
          <Button variant="outline" size="md" onClick={() => router.push("/admin/backup")}>
            <DownloadCloud className="size-3.5" /> {t("backup.title")}
          </Button>
        </CardBody>
      </Card>

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={resetDemo}
        loading={resetting}
        title={t("common.confirmTitle")}
        message={t("set.resetDemoConfirm")}
        confirmLabel={t("set.resetDemo")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
