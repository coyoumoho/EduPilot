"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GraduationCap, Printer, Save } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface Options {
  classes: { id: number; name: string }[];
  subjects: { id: number; code: string; name: string }[];
  terms: { id: number; name: string; academic_year_id: number }[];
  currentYear: number | null;
}

interface GradeRow {
  id: number;
  student_id: number;
  title: string;
  score: number;
  max_score: number;
  coefficient: number;
  exam_date: string;
  category_id: number | null;
  term_id: number | null;
}

interface GradesData {
  class: { id: number; name: string };
  subject: { id: number; name_ar: string; name_en: string; name_fr: string };
  students: { id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null }[];
  grades: GradeRow[];
  categories: { id: number; code: string; name_ar: string; name_en: string; name_fr: string }[];
}

interface AssessmentGroup {
  key: string;
  title: string;
  coefficient: number;
  max_score: number;
  exam_date: string;
  category_id: number | null;
  grades: GradeRow[];
}

const EMPTY_FORM = { title: "", coefficient: "1", max_score: "20", exam_date: new Date().toISOString().slice(0, 10), category_id: "" };

function groupAssessments(grades: GradeRow[]): AssessmentGroup[] {
  const map = new Map<string, AssessmentGroup>();
  for (const g of grades) {
    const key = `${g.title}|${g.exam_date}|${g.coefficient}|${g.max_score}|${g.category_id ?? 0}`;
    let grp = map.get(key);
    if (!grp) {
      grp = { key, title: g.title, coefficient: g.coefficient, max_score: g.max_score, exam_date: g.exam_date, category_id: g.category_id, grades: [] };
      map.set(key, grp);
    }
    grp.grades.push(g);
  }
  return [...map.values()];
}

export default function GradesPage() {
  const { t, lang, fmtNumber } = useLang();
  const runAction = useAction();

  const [options, setOptions] = useState<Options | null>(null);
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [termId, setTermId] = useState("");

  const [data, setData] = useState<GradesData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [form, setForm] = useState(EMPTY_FORM);
  const [assessmentKey, setAssessmentKey] = useState(""); // "" = new assessment
  const [scores, setScores] = useState<Record<number, { gradeId?: number; value: string }>>({});

  useEffect(() => {
    apiGet<Options>("/api/academics/options").then((d) => {
      if (!d) return;
      setOptions(d);
      const yearTerms = d.terms.filter((x) => x.academic_year_id === d.currentYear);
      const params = new URLSearchParams(window.location.search);
      const c = params.get("class_id") ?? "";
      const s = params.get("subject_id") ?? "";
      setClassId(c || String(d.classes[0]?.id ?? ""));
      setSubjectId(s || String(d.subjects[0]?.id ?? ""));
      setTermId(String(yearTerms[yearTerms.length - 1]?.id ?? d.terms[d.terms.length - 1]?.id ?? ""));
    });
  }, []);

  const load = useCallback(async () => {
    if (!classId || !subjectId) return;
    setLoading(true);
    const qs = new URLSearchParams({ class_id: classId, subject_id: subjectId });
    if (termId) qs.set("term_id", termId);
    const d = await apiGet<GradesData>(`/api/grades?${qs.toString()}`);
    setData(d);
    setScores({});
    setAssessmentKey("");
    setForm(EMPTY_FORM);
    setLoading(false);
  }, [classId, subjectId, termId]);

  useEffect(() => {
    void load();
  }, [load]);

  const assessments = useMemo(() => (data ? groupAssessments(data.grades) : []), [data]);
  const subjectLabel = useMemo(() => {
    if (!data) return "";
    const s = data.subject;
    return lang === "ar" ? s.name_ar : lang === "fr" ? s.name_fr : s.name_en;
  }, [data, lang]);

  function pickAssessment(key: string) {
    setAssessmentKey(key);
    setFormError("");
    if (!key || !data) {
      setForm(EMPTY_FORM);
      setScores({});
      return;
    }
    const grp = assessments.find((a) => a.key === key);
    if (!grp) return;
    setForm({
      title: grp.title,
      coefficient: String(grp.coefficient),
      max_score: String(grp.max_score),
      exam_date: grp.exam_date,
      category_id: grp.category_id ? String(grp.category_id) : "",
    });
    const next: Record<number, { gradeId?: number; value: string }> = {};
    for (const g of grp.grades) next[g.student_id] = { gradeId: g.id, value: String(g.score) };
    setScores(next);
  }

  const entered = useMemo(() => {
    const max = Number(form.max_score) || 20;
    const vals = Object.values(scores)
      .map((s) => s.value.trim())
      .filter((v) => v !== "")
      .map((v) => Number(v))
      .filter((n) => Number.isFinite(n));
    const avg = vals.length ? (vals.reduce((a, b) => a + (b / max) * 20, 0) / vals.length) : null;
    return { count: vals.length, average: avg === null ? null : Number(avg.toFixed(2)) };
  }, [scores, form.max_score]);

  async function save() {
    if (!data || !classId || !subjectId) return;
    if (!form.title.trim()) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const payload = {
      class_id: Number(classId),
      subject_id: Number(subjectId),
      term_id: termId ? Number(termId) : undefined,
      category_id: form.category_id ? Number(form.category_id) : undefined,
      title: form.title.trim(),
      coefficient: Number(form.coefficient) || 1,
      max_score: Number(form.max_score) || 20,
      exam_date: form.exam_date,
      entries: data.students.map((s) => {
        const v = scores[s.id]?.value.trim() ?? "";
        return { student_id: s.id, score: v === "" ? null : Number(v), id: scores[s.id]?.gradeId };
      }),
    };
    const success = await runAction(() => apiFetch("/api/grades", { method: "POST", body: payload }), {
      success: t("gr.saved"),
    });
    setSaving(false);
    if (success) void load();
  }

  const classAvg = entered.average;

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader
        title={t("gr.title")}
        subtitle={data ? t("gr.bulkTitle", { subject: subjectLabel, class: data.class.name }) : undefined}
      />

      {/* filters */}
      <Card>
        <div className="p-4">
          <FormRow>
            <Field label={t("students.class")}>
              <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">{t("common.select")}</option>
                {(options?.classes ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label={t("gr.subject")}>
              <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                <option value="">{t("common.select")}</option>
                {(options?.subjects ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label={t("gr.term")}>
              <Select value={termId} onChange={(e) => setTermId(e.target.value)}>
                <option value="">{t("common.none")}</option>
                {(options?.terms ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label={t("gr.existingAssessments")}>
              <Select value={assessmentKey} onChange={(e) => pickAssessment(e.target.value)}>
                <option value="">{t("gr.newAssessment")}</option>
                {assessments.map((a) => (
                  <option key={a.key} value={a.key}>{`${a.title} · ${a.exam_date} · ${a.grades.length}`}</option>
                ))}
              </Select>
            </Field>
          </FormRow>
        </div>
      </Card>

      {loading || !options ? (
        <Card><div className="p-4 space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div></Card>
      ) : !classId || !subjectId ? (
        <Card><EmptyState icon={<GraduationCap className="size-6" />} title={t("att.selectClassFirst")} /></Card>
      ) : !data || data.students.length === 0 ? (
        <Card><EmptyState icon={<GraduationCap className="size-6" />} title={t("common.noData")} /></Card>
      ) : (
        <>
          {/* assessment form */}
          <Card>
            <CardHeader title={assessmentKey ? t("gr.edit") : t("gr.add")} subtitle={t("gr.missingExcluded")} />
            <div className="p-4 space-y-3">
              <FormRow cols={3}>
                <Field label={t("gr.titleField")} required>
                  <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </Field>
                <Field label={t("gr.category")}>
                  <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                    <option value="">{t("common.none")}</option>
                    {data.categories.map((c) => (
                      <option key={c.id} value={c.id}>{lang === "ar" ? c.name_ar : lang === "fr" ? c.name_fr : c.name_en}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("gr.examDate")} required>
                  <Input type="date" dir="ltr" value={form.exam_date} onChange={(e) => setForm({ ...form, exam_date: e.target.value })} />
                </Field>
                <Field label={t("gr.coefficient")}>
                  <Input type="number" min="0" step="0.5" dir="ltr" value={form.coefficient} onChange={(e) => setForm({ ...form, coefficient: e.target.value })} />
                </Field>
                <Field label={t("gr.maxScore")}>
                  <Input type="number" min="1" step="1" dir="ltr" value={form.max_score} onChange={(e) => setForm({ ...form, max_score: e.target.value })} />
                </Field>
              </FormRow>
              {formError && <p className="text-xs text-rose-600">{formError}</p>}
            </div>
          </Card>

          {/* per-student scores */}
          <Card>
            <CardHeader
              title={t("gr.score")}
              subtitle={t("gr.enteredCount", { n: entered.count, total: data.students.length })}
              actions={
                <Button onClick={save} loading={saving}>
                  <Save className="size-3.5" /> {t("common.save")}
                </Button>
              }
            />
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[480px]">
                <thead>
                  <tr className="border-b border-[var(--color-line)] text-navy-500 text-xs">
                    <th className="px-4 py-2.5 text-start font-medium">{t("att.student")}</th>
                    <th className="px-4 py-2.5 text-start font-medium w-28">{t("gr.score")}</th>
                    <th className="px-4 py-2.5 text-start font-medium w-24">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.id} className="border-b border-[var(--color-line)] last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <span className="size-7 rounded-full bg-navy-100 text-navy-600 text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {(s.first_name[0] ?? "")}{(s.last_name[0] ?? "")}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-navy-900 truncate">{s.last_name}, {s.first_name}</p>
                            {s.name_ar && <p dir="rtl" className="text-[10px] text-navy-400 truncate">{s.name_ar}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <Input
                          type="number"
                          min="0"
                          max={form.max_score}
                          step="0.25"
                          dir="ltr"
                          value={scores[s.id]?.value ?? ""}
                          onChange={(e) => setScores({ ...scores, [s.id]: { gradeId: scores[s.id]?.gradeId, value: e.target.value } })}
                          className="h-9 w-24"
                          placeholder="—"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          title={t("gr.printReportCard")}
                          onClick={() => window.open(`/print/report-card/${s.id}`, "_blank")}
                        >
                          <Printer className="size-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-[var(--color-line)]">
              <Badge tone="teal">{t("gr.classAvg")}: {classAvg === null ? "—" : fmtNumber(classAvg, 2)}</Badge>
              <Badge tone="navy">{t("gr.missingExcluded")}</Badge>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
