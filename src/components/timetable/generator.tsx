"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Wand2, Save, Play, CheckCircle2, XCircle, AlertTriangle, Plus, Trash2 } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/stat";
import { apiGet, apiFetch } from "@/lib/offline";

/**
 * Timetable generator panel — configures the constraints, runs the local
 * generation engine, explains blockers, previews the result and applies it.
 * Locked lessons are preserved by the engine and shown distinctly.
 */

interface Config {
  days: number[];
  dayStart: string;
  dayEnd: string;
  periodMinutes: number;
  breaks: { start: string; end: string }[];
  maxTeacherPerDay: number;
  maxClassPerDay: number;
  maxSameSubjectPerDay: number;
  teacherBusy: { teacher_id: number; day: number; start: string; end: string }[];
  subjectHours: { class_id: number; subject_id: number; teacher_id: number; hours: number }[];
}

interface GenResult {
  preview: true;
  generationId: number;
  config: Config;
  sessions: {
    class_id: number;
    class_name: string;
    subject_id: number;
    subject_name: string;
    teacher_id: number;
    teacher_name: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
    room: string | null;
  }[];
  blockers: { kind: string; message: string; class_id?: number }[];
  stats: { classes: number; requiredHours: number; placed: number; unplaced: number; slotsPerWeek: number; teacherWeeklyLoad: { teacher_id: number; teacher_name: string; hours: number }[] };
}

const DAY_KEYS = [1, 2, 3, 4, 5, 6];

export function TimetableGenerator({ onApplied }: { onApplied: () => void }) {
  const { t, lang, weekdayNames } = useLang();
  const action = useAction();
  const weekdays = weekdayNames();

  const [cfg, setCfg] = useState<Config | null>(null);
  const [classes, setClasses] = useState<{ id: number; name: string; room: string | null; capacity: number }[]>([]);
  const [subjects, setSubjects] = useState<{ id: number; name_en: string; name_fr: string; name_ar: string }[]>([]);
  const [teachers, setTeachers] = useState<{ id: number; first_name: string; last_name: string }[]>([]);
  const [assignments, setAssignments] = useState<{ class_id: number; subject_id: number; teacher_id: number }[]>([]);
  const [selectedClasses, setSelectedClasses] = useState<number[]>([]);
  const [result, setResult] = useState<GenResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const d = await apiGet<{
      config: Config;
      classes: { id: number; name: string; room: string | null; capacity: number }[];
      subjects: { id: number; name_en: string; name_fr: string; name_ar: string }[];
      teachers: { id: number; first_name: string; last_name: string }[];
      assignments: { class_id: number; subject_id: number; teacher_id: number }[];
    }>("/api/timetable/constraints");
    if (!d) return;
    setCfg(d.config);
    setClasses(d.classes ?? []);
    setSubjects(d.subjects ?? []);
    setTeachers(d.teachers ?? []);
    setAssignments(d.assignments ?? []);
    setSelectedClasses((prev) => (prev.length ? prev : (d.classes ?? []).slice(0, 1).map((c) => c.id)));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const teacherName = (id: number) => {
    const tc = teachers.find((x) => x.id === id);
    return tc ? `${tc.first_name} ${tc.last_name}` : `#${id}`;
  };
  void teacherName;
  const subjectName = (s: { name_en: string; name_fr: string; name_ar: string }) =>
    lang === "ar" ? s.name_ar : lang === "fr" ? s.name_fr : s.name_en;

  const assignmentFor = (classId: number, subjectId: number) =>
    assignments.find((a) => a.class_id === classId && a.subject_id === subjectId);

  const hoursFor = (classId: number, subjectId: number) =>
    cfg?.subjectHours.find((h) => h.class_id === classId && h.subject_id === subjectId);

  const setHours = (classId: number, subjectId: number, teacherId: number, hours: number) => {
    setCfg((c) => {
      if (!c) return c;
      const rest = c.subjectHours.filter((h) => !(h.class_id === classId && h.subject_id === subjectId));
      if (hours > 0) rest.push({ class_id: classId, subject_id: subjectId, teacher_id: teacherId, hours });
      return { ...c, subjectHours: rest };
    });
  };

  const generate = useCallback(async () => {
    if (!cfg || !selectedClasses.length) return;
    setBusy(true);
    setResult(null);
    await action(
      async () => {
        const d = await apiFetch<GenResult>("/api/timetable/generate", {
          method: "POST",
          body: {
            class_ids: selectedClasses,
            config: { ...cfg, subjectHours: cfg.subjectHours.filter((h) => selectedClasses.includes(h.class_id)) },
          },
        });
        setResult(d);
      },
      {}
    );
    setBusy(false);
  }, [cfg, selectedClasses, action]);

  const apply = useCallback(async () => {
    setBusy(true);
    const okApply = await action(
      async () => {
        await apiFetch("/api/timetable/generate", {
          method: "POST",
          body: {
            class_ids: selectedClasses,
            apply: true,
            config: { ...cfg, subjectHours: cfg?.subjectHours.filter((h) => selectedClasses.includes(h.class_id)) ?? [] },
          },
        });
      },
      { success: t("ttg.applied", { n: result?.stats.placed ?? 0 }) }
    );
    setBusy(false);
    setConfirmApply(false);
    if (okApply) {
      setResult(null);
      onApplied();
    }
  }, [cfg, selectedClasses, action, t, result, onApplied]);

  const saveConfig = useCallback(async () => {
    await action(
      async () => {
        await apiFetch("/api/timetable/constraints", { method: "POST", body: { config: cfg } });
      },
      { success: t("ttg.configSaved") }
    );
  }, [cfg, action, t]);

  const slotsPerWeek = useMemo(() => {
    if (!cfg) return 0;
    const [sh, sm] = cfg.dayStart.split(":").map(Number);
    const [eh, em] = cfg.dayEnd.split(":").map(Number);
    const total = (eh * 60 + em - (sh * 60 + sm)) * cfg.days.length;
    const breakOverlap = cfg.breaks.length * cfg.periodMinutes * cfg.days.length;
    const usable = total - breakOverlap;
    return Math.max(0, Math.floor(usable / Math.max(cfg.periodMinutes, 1)));
  }, [cfg]);

  if (!cfg) {
    return (
      <Card>
        <CardHeader title={t("ttg.title")} />
        <div className="p-4">
          <Skeleton className="h-32" />
        </div>
      </Card>
    );
  }

  const hardBlockers = result?.blockers.filter(
    (b) => b.kind === "no_valid_slot" || b.kind === "insufficient_slots" || b.kind === "invalid_config"
  ) ?? [];

  return (
    <Card>
      <CardHeader
        title={t("ttg.title")}
        subtitle={`${t("ttg.slotsPerWeek")}: ${slotsPerWeek}`}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void saveConfig()}>
              <Save className="size-3.5" /> {t("ttg.saveConfig")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
              <Wand2 className="size-3.5" /> {t("ttg.config")}
            </Button>
            <Button size="sm" onClick={() => void generate()} disabled={busy || !selectedClasses.length}>
              <Play className="size-3.5" /> {t("ttg.generate")}
            </Button>
          </div>
        }
      />

      <div className="px-4 pb-4 space-y-4">
        {/* ---- class selection ---- */}
        <div>
          <p className="text-xs font-medium text-navy-700 mb-2">{t("ttg.selectClasses")}</p>
          <div className="flex flex-wrap gap-2">
            {classes.map((c) => {
              const on = selectedClasses.includes(c.id);
              return (
                <button
                  key={c.id}
                  className={`px-3 h-8 rounded-lg text-xs font-medium border transition-colors ${
                    on ? "bg-navy-900 text-white border-navy-900" : "bg-white text-navy-600 border-navy-200 hover:bg-navy-50"
                  }`}
                  onClick={() => setSelectedClasses((prev) => (on ? prev.filter((x) => x !== c.id) : [...prev, c.id]))}
                >
                  {c.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* ---- hours matrix (per selected class) ---- */}
        {selectedClasses.length > 0 && (
          <div className="space-y-3">
            {selectedClasses.map((cid) => {
              const cls = classes.find((c) => c.id === cid);
              return (
                <details key={cid} className="rounded-xl border border-[var(--color-line)] overflow-hidden" open={selectedClasses.length === 1}>
                  <summary className="px-4 py-2.5 text-sm font-medium text-navy-800 bg-navy-50/60 cursor-pointer select-none">
                    {t("ttg.hoursMatrix")} — {cls?.name}
                  </summary>
                  <div className="p-4 space-y-2">
                    <p className="text-[11px] text-navy-400">{t("ttg.hoursHint")}</p>
                    {subjects.map((s) => {
                      const assign = assignmentFor(cid, s.id);
                      const h = hoursFor(cid, s.id);
                      return (
                        <div key={s.id} className="flex items-center gap-2">
                          <span className="text-xs text-navy-700 w-32 truncate">{subjectName(s)}</span>
                          <Select
                            className="h-8 w-40 text-xs"
                            value={String(h?.teacher_id ?? assign?.teacher_id ?? "")}
                            onChange={(e) => setHours(cid, s.id, Number(e.target.value), h?.hours ?? 0)}
                          >
                            <option value="">—</option>
                            {teachers.map((tc) => (
                              <option key={tc.id} value={tc.id}>
                                {tc.first_name} {tc.last_name}
                              </option>
                            ))}
                          </Select>
                          <Input
                            type="number"
                            min={0}
                            max={30}
                            className="h-8 w-20 text-xs"
                            value={h?.hours ?? 0}
                            onChange={(e) =>
                              setHours(cid, s.id, h?.teacher_id ?? assign?.teacher_id ?? 0, Math.max(0, Math.min(30, Number(e.target.value) || 0)))
                            }
                          />
                          <span className="text-[10px] text-navy-400">{t("ttg.hoursPerWeek")}</span>
                        </div>
                      );
                    })}
                  </div>
                </details>
              );
            })}
          </div>
        )}

        {/* ---- preview results ---- */}
        {result && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-navy-50 p-3">
                <p className="text-[10px] text-navy-400">{t("ttg.placed")}</p>
                <p className="text-lg font-semibold text-navy-900 tabular-nums">{result.stats.placed}</p>
              </div>
              <div className="rounded-xl bg-navy-50 p-3">
                <p className="text-[10px] text-navy-400">{t("ttg.unplaced")}</p>
                <p className={`text-lg font-semibold tabular-nums ${result.stats.unplaced ? "text-rose-600" : "text-navy-900"}`}>{result.stats.unplaced}</p>
              </div>
              <div className="rounded-xl bg-navy-50 p-3">
                <p className="text-[10px] text-navy-400">{t("ttg.requiredHours")}</p>
                <p className="text-lg font-semibold text-navy-900 tabular-nums">{result.stats.requiredHours}</p>
              </div>
              <div className="rounded-xl bg-navy-50 p-3">
                <p className="text-[10px] text-navy-400">{t("ttg.slotsPerWeek")}</p>
                <p className="text-lg font-semibold text-navy-900 tabular-nums">{result.stats.slotsPerWeek}</p>
              </div>
            </div>

            {/* blockers — the EXPLANATION of impossible constraints */}
            {result.blockers.length === 0 ? (
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 bg-emerald-50 rounded-xl px-4 py-3">
                <CheckCircle2 className="size-4" /> {t("ttg.noBlockers")}
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 space-y-1.5">
                <p className="text-xs font-semibold text-amber-800 flex items-center gap-1.5">
                  <AlertTriangle className="size-3.5" /> {t("ttg.blockers")}
                </p>
                {result.blockers.map((b, i) => (
                  <p key={i} className="text-[11px] text-amber-800 flex items-start gap-1.5">
                    <XCircle className="size-3 mt-0.5 shrink-0" />
                    <span>
                      <span className="font-medium">{t(`ttg.blocker.${b.kind}`)}</span> — {b.message}
                    </span>
                  </p>
                ))}
              </div>
            )}

            {/* generated sessions by class/day */}
            <div className="space-y-2">
              {selectedClasses.map((cid) => {
                const cls = classes.find((c) => c.id === cid);
                const rows = result.sessions.filter((s) => s.class_id === cid);
                if (!rows.length) return null;
                return (
                  <div key={cid} className="rounded-xl border border-[var(--color-line)] overflow-hidden">
                    <p className="px-4 py-2 text-xs font-semibold text-navy-800 bg-navy-50/60">{cls?.name}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 p-3">
                      {DAY_KEYS.filter((d) => cfg.days.includes(d)).map((d) => {
                        const dayRows = rows.filter((r) => r.day_of_week === d).sort((a, b) => a.start_time.localeCompare(b.start_time));
                        if (!dayRows.length) return null;
                        return (
                          <div key={d} className="rounded-lg bg-navy-50/40 px-2.5 py-2">
                            <p className="text-[10px] font-semibold text-navy-500 mb-1">{weekdays[d - 1]}</p>
                            {dayRows.map((r, i) => (
                              <p key={i} className="text-[11px] text-navy-800 flex items-center gap-1">
                                <span dir="ltr" className="font-mono text-[10px] text-navy-400">
                                  {r.start_time}
                                </span>
                                {r.subject_name}
                              </p>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <Button onClick={() => setConfirmApply(true)} disabled={hardBlockers.length > 0} className="w-full sm:w-auto">
              <CheckCircle2 className="size-4" /> {t("ttg.apply")}
            </Button>
            {hardBlockers.length > 0 && (
              <p className="text-[11px] text-rose-600">
                {t("ttg.blocker.no_valid_slot")} — {hardBlockers.length}
              </p>
            )}
          </div>
        )}

        {!result && (
          <div className="text-[11px] text-navy-400 bg-navy-50/60 rounded-xl px-4 py-3">
            <p>{t("ttg.locked")}</p>
          </div>
        )}
      </div>

      {/* ---- config modal ---- */}
      <Modal open={open} onClose={() => setOpen(false)} title={t("ttg.config")}>
        <div className="space-y-4 w-full">
          <Field label={t("ttg.schoolHours")}>
            <FormRow>
              <Input type="time" value={cfg.dayStart} onChange={(e) => setCfg({ ...cfg, dayStart: e.target.value })} />
              <Input type="time" value={cfg.dayEnd} onChange={(e) => setCfg({ ...cfg, dayEnd: e.target.value })} />
            </FormRow>
          </Field>
          <Field label={t("ttg.periodMinutes")}>
            <Input type="number" min={30} max={120} step={5} value={cfg.periodMinutes} onChange={(e) => setCfg({ ...cfg, periodMinutes: Number(e.target.value) || 60 })} />
          </Field>
          <Field label={t("ttg.selectClasses")}>
            <div className="flex flex-wrap gap-1.5">
              {DAY_KEYS.map((d) => {
                const on = cfg.days.includes(d);
                return (
                  <button
                    key={d}
                    className={`px-2.5 h-8 rounded-lg text-xs font-medium border ${on ? "bg-navy-900 text-white border-navy-900" : "bg-white text-navy-600 border-navy-200"}`}
                    onClick={() => setCfg({ ...cfg, days: on ? cfg.days.filter((x) => x !== d) : [...cfg.days, d].sort() })}
                  >
                    {weekdays[d - 1]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label={t("ttg.breaks")}>
            <div className="space-y-2">
              {cfg.breaks.map((b, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input type="time" value={b.start} onChange={(e) => setCfg({ ...cfg, breaks: cfg.breaks.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                  <Input type="time" value={b.end} onChange={(e) => setCfg({ ...cfg, breaks: cfg.breaks.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                  <button className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" onClick={() => setCfg({ ...cfg, breaks: cfg.breaks.filter((_, j) => j !== i) })}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => setCfg({ ...cfg, breaks: [...cfg.breaks, { start: "12:00", end: "13:00" }] })}>
                <Plus className="size-3" /> {t("ttg.addBreak")}
              </Button>
            </div>
          </Field>
          <FormRow>
            <Field label={t("ttg.maxTeacherPerDay")}>
              <Input type="number" min={1} max={10} value={cfg.maxTeacherPerDay} onChange={(e) => setCfg({ ...cfg, maxTeacherPerDay: Number(e.target.value) || 6 })} />
            </Field>
            <Field label={t("ttg.maxClassPerDay")}>
              <Input type="number" min={1} max={10} value={cfg.maxClassPerDay} onChange={(e) => setCfg({ ...cfg, maxClassPerDay: Number(e.target.value) || 7 })} />
            </Field>
          </FormRow>
          <Field label={t("ttg.maxSameSubjectPerDay")}>
            <Input type="number" min={1} max={6} value={cfg.maxSameSubjectPerDay} onChange={(e) => setCfg({ ...cfg, maxSameSubjectPerDay: Number(e.target.value) || 2 })} />
          </Field>
          <Field label={t("ttg.teacherBusy")}>
            <div className="space-y-2">
              {cfg.teacherBusy.map((b, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <Select
                    className="h-8 w-36 text-xs"
                    value={String(b.teacher_id)}
                    onChange={(e) => setCfg({ ...cfg, teacherBusy: cfg.teacherBusy.map((x, j) => (j === i ? { ...x, teacher_id: Number(e.target.value) } : x)) })}
                  >
                    {teachers.map((tc) => (
                      <option key={tc.id} value={tc.id}>
                        {tc.first_name} {tc.last_name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    className="h-8 w-28 text-xs"
                    value={String(b.day)}
                    onChange={(e) => setCfg({ ...cfg, teacherBusy: cfg.teacherBusy.map((x, j) => (j === i ? { ...x, day: Number(e.target.value) } : x)) })}
                  >
                    {DAY_KEYS.map((d) => (
                      <option key={d} value={d}>
                        {weekdays[d - 1]}
                      </option>
                    ))}
                  </Select>
                  <Input type="time" className="h-8" value={b.start} onChange={(e) => setCfg({ ...cfg, teacherBusy: cfg.teacherBusy.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
                  <Input type="time" className="h-8" value={b.end} onChange={(e) => setCfg({ ...cfg, teacherBusy: cfg.teacherBusy.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
                  <button className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50" onClick={() => setCfg({ ...cfg, teacherBusy: cfg.teacherBusy.filter((_, j) => j !== i) })}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              {teachers.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setCfg({ ...cfg, teacherBusy: [...cfg.teacherBusy, { teacher_id: teachers[0].id, day: 1, start: "08:00", end: "10:00" }] })}
                >
                  <Plus className="size-3" /> {t("ttg.addBusy")}
                </Button>
              )}
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t("common.close")}
            </Button>
            <Button
              onClick={() => {
                void saveConfig();
                setOpen(false);
              }}
            >
              <Save className="size-3.5" /> {t("ttg.saveConfig")}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmApply}
        onClose={() => setConfirmApply(false)}
        title={t("ttg.apply")}
        message={t("ttg.confirmApply")}
        confirmLabel={t("common.confirm")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void apply()}
      />
    </Card>
  );
}
