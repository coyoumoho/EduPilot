"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Pencil, Star, CalendarDays, Trash2, Layers, School } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { PageHeader, Skeleton } from "@/components/ui/stat";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";

interface YearRow {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  is_current: number;
  terms_count: number;
  classes_count: number;
}
interface TermRow {
  id: number;
  academic_year_id: number;
  name: string;
  start_date: string;
  end_date: string;
}
interface LevelRow {
  id: number;
  name: string;
  level_order: number;
}
interface YearsData {
  years: YearRow[];
  terms: TermRow[];
  levels: LevelRow[];
  currentYearId: number | null;
}

const EMPTY_YEAR = { name: "", start_date: "", end_date: "" };
const EMPTY_TERM = { academic_year_id: "", name: "", start_date: "", end_date: "" };

export default function AcademicsPage() {
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const [data, setData] = useState<YearsData | null>(null);

  const [yearOpen, setYearOpen] = useState(false);
  const [editingYear, setEditingYear] = useState<YearRow | null>(null);
  const [yearForm, setYearForm] = useState(EMPTY_YEAR);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [termOpen, setTermOpen] = useState(false);
  const [termForm, setTermForm] = useState(EMPTY_TERM);

  const [levelForm, setLevelForm] = useState({ name: "", level_order: "" });
  const [levelError, setLevelError] = useState("");

  const [deleteTerm, setDeleteTerm] = useState<TermRow | null>(null);
  const [deleteLevel, setDeleteLevel] = useState<LevelRow | null>(null);

  const load = useCallback(async () => {
    const d = await apiGet<YearsData>("/api/academic-years");
    setData(d);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function errText(e: unknown): string {
    if (e instanceof ApiError) {
      if (e.message === "term_name_exists") return t("acad.termExists");
      if (e.message === "level_name_exists") return t("acad.levelExists");
      if (e.message === "year_name_exists" || e.code === "duplicate") return t("acad.yearExists");
      if (e.code === "in_use") return t("acad.levelInUse");
      return e.message;
    }
    return t("common.error");
  }

  function openYear(y: YearRow | null) {
    setEditingYear(y);
    setFormError("");
    setYearForm(
      y
        ? { name: y.name, start_date: y.start_date.slice(0, 10), end_date: y.end_date.slice(0, 10) }
        : { name: "", start_date: new Date().toISOString().slice(0, 10), end_date: "" }
    );
    setYearOpen(true);
  }

  async function saveYear() {
    if (!yearForm.name.trim() || !yearForm.start_date || !yearForm.end_date) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    try {
      if (editingYear) {
        await apiFetch("/api/academic-years", {
          method: "PATCH",
          body: { id: editingYear.id, ...yearForm, name: yearForm.name.trim() },
        });
      } else {
        await apiFetch("/api/academic-years", { method: "POST", body: { ...yearForm, name: yearForm.name.trim() } });
      }
      toast("success", t("common.saved"));
      setYearOpen(false);
      void load();
    } catch (e) {
      setFormError(errText(e));
    }
    setSaving(false);
  }

  async function setCurrent(y: YearRow) {
    try {
      await apiFetch("/api/academic-years", { method: "POST", body: { action: "set_current", id: y.id } });
      toast("success", t("common.saved"));
      void load();
    } catch (e) {
      toast("error", errText(e));
    }
  }

  function openTerm(yearId: number) {
    setFormError("");
    setTermForm({ ...EMPTY_TERM, academic_year_id: String(yearId) });
    setTermOpen(true);
  }

  async function saveTerm() {
    if (!termForm.name.trim() || !termForm.start_date || !termForm.end_date) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    try {
      await apiFetch("/api/academic-years", {
        method: "POST",
        body: {
          action: "add_term",
          academic_year_id: Number(termForm.academic_year_id),
          name: termForm.name.trim(),
          start_date: termForm.start_date,
          end_date: termForm.end_date,
        },
      });
      toast("success", t("common.saved"));
      setTermOpen(false);
      void load();
    } catch (e) {
      setFormError(errText(e));
    }
    setSaving(false);
  }

  async function doDeleteTerm() {
    if (!deleteTerm) return;
    try {
      await apiFetch("/api/academic-years", { method: "POST", body: { action: "delete_term", term_id: deleteTerm.id } });
      toast("success", t("common.deleted"));
    } catch (e) {
      toast("error", e instanceof ApiError && e.code === "in_use" ? t("acad.termInUse") : errText(e));
    }
    setDeleteTerm(null);
    void load();
  }

  async function addLevel() {
    const order = Number(levelForm.level_order);
    if (!levelForm.name.trim() || !order) {
      setLevelError(t("common.validation"));
      return;
    }
    try {
      await apiFetch("/api/academic-years", {
        method: "POST",
        body: { action: "add_level", name: levelForm.name.trim(), level_order: order },
      });
      toast("success", t("common.saved"));
      setLevelForm({ name: "", level_order: "" });
      setLevelError("");
      void load();
    } catch (e) {
      setLevelError(e instanceof ApiError && e.code === "duplicate" ? t("acad.levelExists") : errText(e));
    }
  }

  async function doDeleteLevel() {
    if (!deleteLevel) return;
    try {
      await apiFetch("/api/academic-years", { method: "POST", body: { action: "delete_level", level_id: deleteLevel.id } });
      toast("success", t("common.deleted"));
    } catch (e) {
      toast("error", e instanceof ApiError && e.code === "in_use" ? t("acad.levelInUse") : errText(e));
    }
    setDeleteLevel(null);
    void load();
  }

  const termsOf = (yearId: number) => (data?.terms ?? []).filter((tm) => tm.academic_year_id === yearId);

  return (
    <div>
      <PageHeader
        title={t("acad.title")}
        subtitle={data ? `${data.years.length} · ${data.levels.length}` : undefined}
        actions={<Button size="md" onClick={() => openYear(null)}><Plus className="size-3.5" /> {t("acad.addYear")}</Button>}
      />

      {!data ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-40 rounded-2xl" />)}
        </div>
      ) : (
        <div className="space-y-6">
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.years.map((y) => (
              <Card key={y.id}>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <School className="size-4 text-navy-400" />
                      {y.name}
                      {y.is_current ? <Badge tone="green">{t("acad.current")}</Badge> : null}
                    </span>
                  }
                  subtitle={`${fmtDate(y.start_date)} → ${fmtDate(y.end_date)}`}
                  actions={
                    <>
                      {!y.is_current && (
                        <Button size="sm" variant="outline" onClick={() => setCurrent(y)} title={t("acad.setCurrent")}>
                          <Star className="size-3.5" />
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => openYear(y)} title={t("common.edit")}>
                        <Pencil className="size-3.5" />
                      </Button>
                    </>
                  }
                />
                <CardBody className="pt-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="navy">{t("classes.count", { n: y.classes_count })}</Badge>
                    <Badge tone="teal">{t("acad.termsCount", { n: y.terms_count })}</Badge>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-navy-500 mb-1.5">{t("acad.terms")}</p>
                    {termsOf(y.id).length === 0 ? (
                      <p className="text-xs text-navy-400">{t("common.noData")}</p>
                    ) : (
                      <ul className="divide-y divide-[var(--color-line)] rounded-xl border border-[var(--color-line)]">
                        {termsOf(y.id).map((tm) => (
                          <li key={tm.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                            <CalendarDays className="size-3.5 text-navy-300 shrink-0" />
                            <span className="font-medium text-navy-800">{tm.name}</span>
                            <span className="text-navy-400 text-[11px]">
                              {fmtDate(tm.start_date)} → {fmtDate(tm.end_date)}
                            </span>
                            <button
                              className="ms-auto p-1 rounded-md hover:bg-rose-50 text-navy-300 hover:text-rose-500"
                              onClick={() => setDeleteTerm(tm)}
                              title={t("common.delete")}
                              aria-label={t("common.delete")}
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Button size="sm" variant="ghost" className="mt-2" onClick={() => openTerm(y.id)}>
                      <Plus className="size-3.5" /> {t("acad.addTerm")}
                    </Button>
                  </div>
                </CardBody>
              </Card>
            ))}
            {data.years.length === 0 && (
              <Card className="md:col-span-2 xl:col-span-3">
                <CardBody className="py-10 text-center text-sm text-navy-400">{t("acad.noYears")}</CardBody>
              </Card>
            )}
          </section>

          <Card>
            <CardHeader title={<span className="flex items-center gap-2"><Layers className="size-4 text-navy-400" /> {t("acad.levels")}</span>} />
            <CardBody className="space-y-4">
              {data.levels.length === 0 ? (
                <p className="text-sm text-navy-400">{t("acad.noLevels")}</p>
              ) : (
                <ul className="divide-y divide-[var(--color-line)] rounded-xl border border-[var(--color-line)] max-h-96 overflow-y-auto">
                  {data.levels.map((l) => (
                    <li key={l.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                      <span className="size-6 rounded-lg bg-navy-100 text-navy-600 text-[11px] font-semibold flex items-center justify-center tabular-nums">
                        {l.level_order}
                      </span>
                      <span className="font-medium text-navy-900">{l.name}</span>
                      <button
                        className="ms-auto p-1.5 rounded-md hover:bg-rose-50 text-navy-300 hover:text-rose-500"
                        onClick={() => setDeleteLevel(l)}
                        title={t("common.delete")}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <FormRow>
                <Field label={t("acad.name")}>
                  <Input value={levelForm.name} onChange={(e) => setLevelForm({ ...levelForm, name: e.target.value })} placeholder="e.g. Grade 6" />
                </Field>
                <Field label={t("acad.levelOrder")}>
                  <div className="flex items-center gap-2">
                    <Input type="number" min={1} dir="ltr" className="w-24" value={levelForm.level_order} onChange={(e) => setLevelForm({ ...levelForm, level_order: e.target.value })} />
                    <Button variant="outline" size="md" onClick={addLevel}><Plus className="size-3.5" /> {t("acad.addLevel")}</Button>
                  </div>
                </Field>
              </FormRow>
              {levelError && <p className="text-xs text-rose-600">{levelError}</p>}
            </CardBody>
          </Card>
        </div>
      )}

      <Modal
        open={yearOpen}
        onClose={() => setYearOpen(false)}
        title={editingYear ? t("acad.editYear") : t("acad.addYear")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setYearOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={saveYear} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("acad.name")} required>
            <Input value={yearForm.name} onChange={(e) => setYearForm({ ...yearForm, name: e.target.value })} placeholder="2025-2026" dir="ltr" />
          </Field>
          <Field label={t("acad.startDate")} required>
            <Input type="date" dir="ltr" value={yearForm.start_date} onChange={(e) => setYearForm({ ...yearForm, start_date: e.target.value })} />
          </Field>
          <Field label={t("acad.endDate")} required>
            <Input type="date" dir="ltr" value={yearForm.end_date} onChange={(e) => setYearForm({ ...yearForm, end_date: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <Modal
        open={termOpen}
        onClose={() => setTermOpen(false)}
        title={t("acad.addTerm")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTermOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={saveTerm} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("acad.termName")} required>
            <Input value={termForm.name} onChange={(e) => setTermForm({ ...termForm, name: e.target.value })} placeholder="T1" dir="ltr" />
          </Field>
          <Field label={t("acad.startDate")} required>
            <Input type="date" dir="ltr" value={termForm.start_date} onChange={(e) => setTermForm({ ...termForm, start_date: e.target.value })} />
          </Field>
          <Field label={t("acad.endDate")} required>
            <Input type="date" dir="ltr" value={termForm.end_date} onChange={(e) => setTermForm({ ...termForm, end_date: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!deleteTerm}
        onClose={() => setDeleteTerm(null)}
        onConfirm={doDeleteTerm}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: deleteTerm?.name ?? "" })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
      />
      <ConfirmDialog
        open={!!deleteLevel}
        onClose={() => setDeleteLevel(null)}
        onConfirm={doDeleteLevel}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: deleteLevel?.name ?? "" })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
