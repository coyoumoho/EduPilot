"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap, Languages, Plus, Trash2 } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Card, CardBody } from "@/components/ui/card";
import { apiFetch } from "@/lib/offline";

interface Level { name: string; level_order: number }
interface ClassDef { name: string; grade_level: string; room: string; capacity: number }
interface SubjectDef { code: string; name_en: string; name_fr: string; name_ar: string; coefficient: number }
interface Term { name: string; start_date: string; end_date: string }

const STEPS = ["welcome", "school", "language", "year", "levels", "classes", "subjects", "admin", "done"] as const;
const STEP_TITLES: Record<string, string> = {
  welcome: "setup.steps.welcome",
  school: "setup.steps.school",
  language: "setup.steps.language",
  year: "setup.steps.year",
  levels: "setup.steps.levels",
  classes: "setup.steps.classes",
  subjects: "setup.steps.subjects",
  admin: "setup.steps.admin",
  done: "setup.steps.done",
};

export default function SetupPage() {
  const { t, setLang } = useLang();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoLoaded, setDemoLoaded] = useState(false);

  const currentYear = new Date().getFullYear();
  const [school, setSchool] = useState({ name_ar: "", name_fr: "", name_en: "", address: "", phone: "", email: "" });
  const [defaults, setDefaults] = useState({ lang: "ar", currency: "MAD", currency_symbol: "DH", tz: "Africa/Casablanca" });
  const [year, setYear] = useState({ name: `${currentYear}-${currentYear + 1}`, start_date: `${currentYear}-09-01`, end_date: `${currentYear + 1}-06-30` });
  const [terms, setTerms] = useState<Term[]>([
    { name: "T1", start_date: `${currentYear}-09-01`, end_date: `${currentYear}-12-20` },
    { name: "T2", start_date: `${currentYear}-12-21`, end_date: `${currentYear + 1}-03-20` },
    { name: "T3", start_date: `${currentYear + 1}-03-21`, end_date: `${currentYear + 1}-06-30` },
  ]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [classes, setClasses] = useState<ClassDef[]>([]);
  const [subjects, setSubjects] = useState<SubjectDef[]>([]);
  const [admin, setAdmin] = useState({ full_name: "", username: "", password: "", email: "" });

  const stepName = STEPS[step];
  const total = STEPS.length;

  const canContinue = useMemo(() => {
    switch (stepName) {
      case "school": return school.name_ar.trim().length > 0;
      case "year": return year.name.trim() && year.start_date && year.end_date;
      case "levels": return levels.length > 0;
      case "classes": return classes.length > 0;
      case "subjects": return subjects.length > 0;
      case "admin": return admin.full_name.trim() && admin.username.trim() && admin.password.length >= 6;
      default: return true;
    }
  }, [stepName, school, year, levels, classes, subjects, admin]);

  async function finish(loadDemo: boolean) {
    setLoading(true);
    setError("");
    try {
      await apiFetch("/api/setup/complete", {
        method: "POST",
        body: { school, defaults, academic_year: year, terms, grade_levels: levels, classes, subjects, admin },
      });
      if (loadDemo) {
        setDemoLoading(true);
        await apiFetch("/api/setup/seed-demo", { method: "POST", body: {} });
        setDemoLoaded(true);
      }
      setStep(total - 1); // done
    } catch (e) {
      setError(String((e as Error).message || e));
    } finally {
      setLoading(false);
      setDemoLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-navy-950 flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-2xl">
        <div className="flex items-center justify-center gap-3 mb-6 text-white">
          <div className="size-11 rounded-xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center">
            <GraduationCap className="size-6 text-teal-300" />
          </div>
          <div>
            <p className="font-semibold text-lg leading-tight">{t("app.name")}</p>
            <p className="text-navy-300 text-xs">{t("setup.title")} · {t("setup.step", { current: Math.min(step + 1, total), total })}</p>
          </div>
        </div>

        {/* progress */}
        <div className="flex gap-1 mb-4">
          {STEPS.map((s, i) => (
            <div key={s} className={`h-1.5 rounded-full flex-1 transition-colors ${i <= step ? "bg-teal-400" : "bg-navy-800"}`} />
          ))}
        </div>

        <Card className="shadow-none">
          <CardBody>
            <h1 className="text-base font-semibold text-navy-900">{t(STEP_TITLES[stepName])}</h1>

            {stepName === "welcome" && (
              <div className="mt-4">
                <p className="text-sm text-navy-500 leading-relaxed">{t("setup.welcomeBody")}</p>
                <div className="mt-5 flex items-center gap-2">
                  <Languages className="size-4 text-navy-300" />
                  {(["ar", "fr", "en"] as const).map((l) => (
                    <button
                      key={l}
                      onClick={() => {
                        setLang(l);
                        setDefaults((d) => ({ ...d, lang: l }));
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium uppercase ${defaults.lang === l ? "bg-navy-900 text-white" : "text-navy-500 hover:bg-navy-100"}`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {stepName === "school" && (
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label={t("setup.schoolNameAr")} required>
                  <Input value={school.name_ar} onChange={(e) => setSchool({ ...school, name_ar: e.target.value })} dir="rtl" />
                </Field>
                <Field label={t("setup.schoolNameFr")}>
                  <Input value={school.name_fr} onChange={(e) => setSchool({ ...school, name_fr: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("setup.schoolNameEn")}>
                  <Input value={school.name_en} onChange={(e) => setSchool({ ...school, name_en: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("common.phone")}>
                  <Input value={school.phone} onChange={(e) => setSchool({ ...school, phone: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("common.email")}>
                  <Input type="email" value={school.email} onChange={(e) => setSchool({ ...school, email: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("common.address")} className="sm:col-span-2">
                  <Input value={school.address} onChange={(e) => setSchool({ ...school, address: e.target.value })} />
                </Field>
              </div>
            )}

            {stepName === "language" && (
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label={t("set.defaultLang")}>
                  <Select value={defaults.lang} onChange={(e) => setDefaults({ ...defaults, lang: e.target.value })}>
                    <option value="ar">{t("common.arabic")}</option>
                    <option value="fr">{t("common.french")}</option>
                    <option value="en">{t("common.english")}</option>
                  </Select>
                </Field>
                <Field label={t("setup.currencyCode")}>
                  <Input value={defaults.currency} onChange={(e) => setDefaults({ ...defaults, currency: e.target.value.toUpperCase() })} dir="ltr" />
                </Field>
                <Field label={t("setup.currencySymbol")}>
                  <Input value={defaults.currency_symbol} onChange={(e) => setDefaults({ ...defaults, currency_symbol: e.target.value })} />
                </Field>
                <Field label={t("setup.timezone")}>
                  <Select value={defaults.tz} onChange={(e) => setDefaults({ ...defaults, tz: e.target.value })}>
                    {["Africa/Casablanca", "Africa/Algiers", "Africa/Tunis", "Africa/Cairo", "Europe/Paris"].map((z) => (
                      <option key={z} value={z}>{z}</option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}

            {stepName === "year" && (
              <div className="mt-4 space-y-4">
                <div className="grid sm:grid-cols-3 gap-4">
                  <Field label={t("setup.yearName")} required>
                    <Input value={year.name} onChange={(e) => setYear({ ...year, name: e.target.value })} placeholder={t("setup.yearExample")} dir="ltr" />
                  </Field>
                  <Field label={t("acad.startDate")} required>
                    <Input type="date" value={year.start_date} onChange={(e) => setYear({ ...year, start_date: e.target.value })} dir="ltr" />
                  </Field>
                  <Field label={t("acad.endDate")} required>
                    <Input type="date" value={year.end_date} onChange={(e) => setYear({ ...year, end_date: e.target.value })} dir="ltr" />
                  </Field>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-navy-700">{t("acad.terms")}</p>
                  {terms.map((term, i) => (
                    <div key={i} className="flex gap-2 items-center">
                      <Input className="w-24" value={term.name} onChange={(e) => setTerms(terms.map((t2, j) => (j === i ? { ...t2, name: e.target.value } : t2)))} />
                      <Input type="date" value={term.start_date} onChange={(e) => setTerms(terms.map((t2, j) => (j === i ? { ...t2, start_date: e.target.value } : t2)))} dir="ltr" />
                      <Input type="date" value={term.end_date} onChange={(e) => setTerms(terms.map((t2, j) => (j === i ? { ...t2, end_date: e.target.value } : t2)))} dir="ltr" />
                      {terms.length > 1 && (
                        <Button variant="ghost" size="icon" onClick={() => setTerms(terms.filter((_, j) => j !== i))}>
                          <Trash2 className="size-4 text-rose-500" />
                        </Button>
                      )}
                    </div>
                  ))}
                  <Button variant="outline" size="sm" onClick={() => setTerms([...terms, { name: `T${terms.length + 1}`, start_date: "", end_date: "" }])}>
                    <Plus className="size-3.5" /> {t("setup.addTerm")}
                  </Button>
                </div>
              </div>
            )}

            {stepName === "levels" && (
              <div className="mt-4 space-y-3">
                {levels.map((lv, i) => (
                  <div key={i} className="flex gap-2 items-center">
                    <Input placeholder={t("setup.levelName")} value={lv.name} onChange={(e) => setLevels(levels.map((l, j) => (j === i ? { ...l, name: e.target.value } : l)))} />
                    <Input className="w-20" type="number" value={lv.level_order} onChange={(e) => setLevels(levels.map((l, j) => (j === i ? { ...l, level_order: Number(e.target.value) } : l)))} dir="ltr" />
                    <Button variant="ghost" size="icon" onClick={() => setLevels(levels.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4 text-rose-500" />
                    </Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setLevels([...levels, { name: "", level_order: levels.length + 1 }])}>
                  <Plus className="size-3.5" /> {t("acad.addLevel")}
                </Button>
              </div>
            )}

            {stepName === "classes" && (
              <div className="mt-4 space-y-3">
                {classes.map((c, i) => (
                  <div key={i} className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_6rem_6rem_auto] gap-2 items-center">
                    <Input placeholder={t("setup.className")} value={c.name} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                    <Select value={c.grade_level} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, grade_level: e.target.value } : x)))}>
                      <option value="">{t("common.select")}</option>
                      {levels.map((l) => (
                        <option key={l.name} value={l.name}>{l.name}</option>
                      ))}
                    </Select>
                    <Input placeholder={t("setup.room")} value={c.room} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, room: e.target.value } : x)))} />
                    <Input type="number" value={c.capacity} onChange={(e) => setClasses(classes.map((x, j) => (j === i ? { ...x, capacity: Number(e.target.value) } : x)))} dir="ltr" />
                    <Button variant="ghost" size="icon" onClick={() => setClasses(classes.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4 text-rose-500" />
                    </Button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={() => setClasses([...classes, { name: "", grade_level: levels[0]?.name ?? "", room: "", capacity: 30 }])}>
                  <Plus className="size-3.5" /> {t("classes.add")}
                </Button>
              </div>
            )}

            {stepName === "subjects" && (
              <div className="mt-4 space-y-3">
                {subjects.map((s, i) => (
                  <div key={i} className="grid grid-cols-2 sm:grid-cols-[6rem_1fr_1fr_1fr_5rem_auto] gap-2 items-center">
                    <Input placeholder={t("setup.subjectCode")} value={s.code} onChange={(e) => setSubjects(subjects.map((x, j) => (j === i ? { ...x, code: e.target.value.toUpperCase() } : x)))} dir="ltr" />
                    <Input placeholder={t("subjects.nameAr")} value={s.name_ar} onChange={(e) => setSubjects(subjects.map((x, j) => (j === i ? { ...x, name_ar: e.target.value } : x)))} dir="rtl" />
                    <Input placeholder={t("subjects.nameFr")} value={s.name_fr} onChange={(e) => setSubjects(subjects.map((x, j) => (j === i ? { ...x, name_fr: e.target.value } : x)))} />
                    <Input placeholder={t("subjects.nameEn")} value={s.name_en} onChange={(e) => setSubjects(subjects.map((x, j) => (j === i ? { ...x, name_en: e.target.value } : x)))} />
                    <Input type="number" step="0.5" value={s.coefficient} onChange={(e) => setSubjects(subjects.map((x, j) => (j === i ? { ...x, coefficient: Number(e.target.value) } : x)))} dir="ltr" />
                    <Button variant="ghost" size="icon" onClick={() => setSubjects(subjects.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4 text-rose-500" />
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSubjects([...subjects, { code: "", name_ar: "", name_fr: "", name_en: "", coefficient: 1 }])}
                >
                  <Plus className="size-3.5" /> {t("subjects.add")}
                </Button>
              </div>
            )}

            {stepName === "admin" && (
              <div className="mt-4 grid sm:grid-cols-2 gap-4">
                <Field label={t("setup.adminName")} required>
                  <Input value={admin.full_name} onChange={(e) => setAdmin({ ...admin, full_name: e.target.value })} />
                </Field>
                <Field label={t("setup.adminUsername")} required>
                  <Input value={admin.username} onChange={(e) => setAdmin({ ...admin, username: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("setup.adminPassword")} required>
                  <Input type="password" value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} dir="ltr" />
                </Field>
                <Field label={t("common.email")}>
                  <Input type="email" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} dir="ltr" />
                </Field>
              </div>
            )}

            {stepName === "done" && (
              <div className="mt-4 space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-navy-900">{t("setup.setupDoneTitle")}</h3>
                  <p className="text-sm text-navy-500 mt-1">{t("setup.setupDoneBody")}</p>
                </div>
                {!demoLoaded && (
                  <div className="rounded-xl border border-teal-200 bg-teal-50 p-4">
                    <p className="text-xs font-semibold text-teal-800">{t("setup.demoTitle")}</p>
                    <p className="text-[11px] text-teal-700 mt-1 leading-relaxed">{t("setup.demoBody")}</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-3"
                      loading={demoLoading}
                      onClick={async () => {
                        setDemoLoading(true);
                        try {
                          await apiFetch("/api/setup/seed-demo", { method: "POST", body: {} });
                          setDemoLoaded(true);
                        } finally {
                          setDemoLoading(false);
                        }
                      }}
                    >
                      {t("setup.loadDemo")}
                    </Button>
                  </div>
                )}
                {demoLoaded && (
                  <p className="text-xs text-teal-700 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">{t("setup.demoLoaded")}</p>
                )}
                <Button onClick={() => router.push("/login")}>{t("setup.goToLogin")}</Button>
              </div>
            )}

            {error && <p className="mt-4 text-xs text-rose-600 bg-rose-50 border border-rose-100 rounded-lg px-3 py-2">{error}</p>}
          </CardBody>

          <div className="flex items-center justify-between px-5 py-4 border-t border-[var(--color-line)]">
            <Button variant="ghost" disabled={step === 0 || stepName === "done"} onClick={() => setStep((s) => Math.max(0, s - 1))}>
              {t("common.back")}
            </Button>
            <div className="flex items-center gap-2">
              {stepName === "admin" && (
                <Button variant="outline" loading={loading} disabled={!canContinue} onClick={() => finish(false)}>
                  {t("setup.setupDoneTitle")}
                </Button>
              )}
              {stepName !== "admin" && stepName !== "done" && (
                <Button
                  disabled={!canContinue}
                  onClick={() => {
                    setError("");
                    setStep((s) => Math.min(total - 1, s + 1));
                  }}
                >
                  {t("common.next")}
                </Button>
              )}
            </div>
          </div>
        </Card>
        {!canContinue && stepName !== "welcome" && stepName !== "done" && (
          <p className="text-center text-[11px] text-navy-400 mt-3">
            {stepName === "admin" ? t("setup.fillRequired") : t("setup.atLeast")}
          </p>
        )}
      </div>
    </div>
  );
}
