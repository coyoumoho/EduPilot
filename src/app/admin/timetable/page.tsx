"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Printer, AlertTriangle, Clock, Users, CalendarDays, Lock, LockOpen } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";
import { TimetableGenerator } from "@/components/timetable/generator";

interface SessionRow {
  id: number;
  class_id: number;
  subject_id: number;
  teacher_id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string | null;
  term_id: number | null;
  locked: number;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  class_name: string;
  teacher_name: string;
}

interface SubjectOpt {
  id: number;
  code: string;
  name_ar: string;
  name_fr: string;
  name_en: string;
}

interface ConflictDetailPayload {
  day: number;
  start: string;
  end: string;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  class_name: string;
  teacher_name: string;
  room: string | null;
}

interface ConflictPair {
  kind: "teacher" | "class" | "room";
  a: ConflictDetailPayload & { id: number };
  b: ConflictDetailPayload & { id: number };
}

const EMPTY_SESSION = {
  id: 0,
  class_id: "",
  subject_id: "",
  teacher_id: "",
  day: "1",
  start_time: "08:00",
  end_time: "09:00",
  room: "",
};

export default function TimetablePage() {
  const { t, lang, weekdayNames, fmtNumber } = useLang();
  const { toast } = useApp();
  const weekdays = weekdayNames();

  const [mode, setMode] = useState<"class" | "teacher">("class");
  const [classId, setClassId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [classes, setClasses] = useState<{ id: number; name: string; level_name: string }[]>([]);
  const [teachers, setTeachers] = useState<{ id: number; name: string }[]>([]);
  const [subjects, setSubjects] = useState<SubjectOpt[]>([]);

  const [sessionOpen, setSessionOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_SESSION);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionRow | null>(null);

  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictPair[] | null>(null);

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string; level_name: string }[]; teachers: { id: number; name: string }[] }>(
      "/api/academics/options"
    ).then((d) => {
      if (d) {
        setClasses(d.classes ?? []);
        setTeachers(d.teachers ?? []);
        // auto-select first class when arriving without a deep link
        const qs = new URLSearchParams(window.location.search);
        if (!qs.get("class_id") && (d.classes ?? []).length) {
          setMode("class");
          setClassId((prev) => prev || String(d.classes![0].id));
        }
      }
    });
    apiGet<{ rows: SubjectOpt[] }>("/api/subjects").then((d) => d && setSubjects(d.rows ?? []));
    // deep link: /admin/timetable?class_id=123
    const qs = new URLSearchParams(window.location.search);
    const c = qs.get("class_id");
    if (c) {
      setMode("class");
      setClassId(c);
    }
  }, []);

  const load = useCallback(async () => {
    if (mode === "class" && !classId) {
      setSessions([]);
      return;
    }
    if (mode === "teacher" && !teacherId) {
      setSessions([]);
      return;
    }
    setLoading(true);
    const qs = new URLSearchParams();
    if (mode === "class") qs.set("class_id", classId);
    else qs.set("teacher_id", teacherId);
    const data = await apiGet<{ rows: SessionRow[] }>(`/api/timetable?${qs}`);
    setSessions(data?.rows ?? []);
    setLoading(false);
  }, [mode, classId, teacherId]);

  const toggleLock = useCallback(
    async (s: SessionRow) => {
      try {
        await apiFetch(`/api/timetable/${s.id}`, {
          method: "PATCH",
          body: { locked: !s.locked },
        });
        void load();
      } catch {
        toast("error", t("common.error"));
      }
    },
    [load, toast, t]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const subjectName = (s: { subject_ar?: string; subject_fr?: string; subject_en?: string; name_ar?: string; name_fr?: string; name_en?: string }) =>
    lang === "ar" ? (s.subject_ar ?? s.name_ar ?? "") : lang === "fr" ? (s.subject_fr ?? s.name_fr ?? "") : (s.subject_en ?? s.name_en ?? "");

  const timeRows = useMemo(
    () => [...new Set(sessions.map((s) => s.start_time))].sort((a, b) => a.localeCompare(b)),
    [sessions]
  );

  const sessionsAt = (day: number, start: string) =>
    sessions.filter((s) => s.day_of_week === day && s.start_time === start);

  const weeklyHours = useMemo(() => {
    const mins = sessions.reduce((acc, s) => {
      const [h1, m1] = s.start_time.split(":").map(Number);
      const [h2, m2] = s.end_time.split(":").map(Number);
      return acc + (h2 * 60 + m2 - (h1 * 60 + m1));
    }, 0);
    return Math.round((mins / 60) * 10) / 10;
  }, [sessions]);

  function parseConflict(message: string): { kind: string; detail: ConflictDetailPayload } | null {
    const i = message.indexOf(":");
    if (i < 0) return null;
    try {
      return { kind: message.slice(0, i), detail: JSON.parse(message.slice(i + 1)) as ConflictDetailPayload };
    } catch {
      return null;
    }
  }

  function conflictText(kind: string, detail: ConflictDetailPayload): string {
    const day = weekdays[Math.max(0, Math.min(6, detail.day - 1))] ?? "";
    const subj = lang === "ar" ? detail.subject_ar : lang === "fr" ? detail.subject_fr : detail.subject_en;
    return t(`tt.${kind}`, { detail: `${day} ${detail.start}–${detail.end} · ${subj} · ${detail.class_name}` });
  }

  function openSession(row: SessionRow | null) {
    setFormError("");
    if (row) {
      setForm({
        id: row.id,
        class_id: String(row.class_id),
        subject_id: String(row.subject_id),
        teacher_id: String(row.teacher_id),
        day: String(row.day_of_week),
        start_time: row.start_time,
        end_time: row.end_time,
        room: row.room ?? "",
      });
    } else {
      setForm({ ...EMPTY_SESSION, class_id: mode === "class" ? classId : classes[0] ? String(classes[0].id) : "" });
    }
    setSessionOpen(true);
  }

  async function saveSession() {
    if (!form.class_id || !form.subject_id || !form.teacher_id || !form.start_time || !form.end_time) {
      setFormError(t("common.validation"));
      return;
    }
    if (form.end_time <= form.start_time) {
      setFormError(t("tt.startTime") + " > " + t("tt.endTime"));
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const body = {
        class_id: Number(form.class_id),
        subject_id: Number(form.subject_id),
        teacher_id: Number(form.teacher_id),
        day_of_week: Number(form.day),
        start_time: form.start_time,
        end_time: form.end_time,
        room: form.room.trim() || undefined,
      };
      if (form.id) await apiFetch(`/api/timetable/${form.id}`, { method: "PATCH", body });
      else await apiFetch("/api/timetable", { method: "POST", body });
      toast("success", t("common.saved"));
      setSessionOpen(false);
      void load();
    } catch (e) {
      if (e instanceof ApiError) {
        const parsed = e.code === "conflict" ? parseConflict(e.message ?? "") : null;
        if (parsed) setFormError(conflictText(parsed.kind, parsed.detail));
        else setFormError(e.message || t("common.error"));
      } else {
        setFormError(t("common.error"));
      }
    }
    setSaving(false);
  }

  async function deleteSession() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/timetable/${deleteTarget.id}`, { method: "DELETE" });
      toast("success", t("common.deleted"));
    } catch (e) {
      toast("error", e instanceof ApiError ? e.message : t("common.error"));
    }
    setDeleteTarget(null);
    void load();
  }

  async function openConflicts() {
    setConflicts(null);
    setConflictsOpen(true);
    const d = await apiGet<{ count: number; conflicts: ConflictPair[] }>("/api/timetable/conflicts");
    setConflicts(d?.conflicts ?? []);
  }

  const conflictBadge = (kind: ConflictPair["kind"]) =>
    kind === "teacher" ? (
      <Badge tone="red">{t("tt.teacher")}</Badge>
    ) : kind === "class" ? (
      <Badge tone="amber">{t("tt.class")}</Badge>
    ) : (
      <Badge tone="violet">{t("tt.room")}</Badge>
    );

  return (
    <div>
      <PageHeader
        title={t("tt.title")}
        subtitle={
          sessions.length ? `${t("tt.sessionsCount", { n: sessions.length })} · ${fmtNumber(weeklyHours, weeklyHours % 1 ? 1 : 0)} ${t("tt.hours")}` : undefined
        }
        actions={
          <>
            <Button variant="outline" size="md" onClick={openConflicts}>
              <AlertTriangle className="size-3.5" /> {t("tt.checkConflicts")}
            </Button>
            <Button
              variant="outline"
              size="md"
              disabled={mode !== "class" || !classId}
              onClick={() => window.open(`/print/timetable/${classId}`, "_blank")}
            >
              <Printer className="size-3.5" /> {t("tt.print")}
            </Button>
            <Button size="md" onClick={() => openSession(null)}>
              <Plus className="size-3.5" /> {t("tt.addSession")}
            </Button>
          </>
        }
      />

      <Card>
        <CardHeader
          title={t("tt.weekly")}
          actions={
            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-navy-200 overflow-hidden text-xs">
                <button
                  className={`px-3 h-8 font-medium ${mode === "class" ? "bg-navy-900 text-white" : "bg-white text-navy-600 hover:bg-navy-50"}`}
                  onClick={() => setMode("class")}
                >
                  {t("tt.byClass")}
                </button>
                <button
                  className={`px-3 h-8 font-medium ${mode === "teacher" ? "bg-navy-900 text-white" : "bg-white text-navy-600 hover:bg-navy-50"}`}
                  onClick={() => setMode("teacher")}
                >
                  {t("tt.byTeacher")}
                </button>
              </div>
              {mode === "class" ? (
                <Select className="w-40 h-8 text-xs" value={classId} onChange={(e) => setClassId(e.target.value)}>
                  <option value="">{t("tt.selectClass")}</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} — {c.level_name}</option>
                  ))}
                </Select>
              ) : (
                <Select className="w-40 h-8 text-xs" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                  <option value="">{t("tt.selectTeacher")}</option>
                  {teachers.map((tc) => (
                    <option key={tc.id} value={tc.id}>{tc.name}</option>
                  ))}
                </Select>
              )}
            </div>
          }
        />
        <CardBody className="p-0">
          {loading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}
            </div>
          ) : !sessions.length ? (
            <EmptyState icon={<CalendarDays className="size-6" />} title={t("tt.noSessions")} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-line)]">
                    <th className="px-2 py-2.5 text-start text-[11px] font-medium text-navy-500 w-20">
                      <Clock className="inline size-3 me-1" />{t("common.time")}
                    </th>
                    {weekdays.slice(0, 6).map((d, i) => (
                      <th key={i} className="px-2 py-2.5 text-start text-[11px] font-semibold text-navy-700">{d}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {timeRows.map((time) => (
                    <tr key={time} className="border-b border-[var(--color-line)] last:border-0">
                      <td className="px-2 py-2 align-top">
                        <span className="text-[11px] font-mono font-semibold text-navy-700 tabular-nums" dir="ltr">{time}</span>
                      </td>
                      {[1, 2, 3, 4, 5, 6].map((day) => {
                        const cell = sessionsAt(day, time);
                        return (
                          <td key={day} className="px-1.5 py-1.5 align-top min-w-32">
                            {cell.map((s) => (
                              <div
                                key={s.id}
                                className="group rounded-lg border border-teal-100 bg-teal-50/60 px-2.5 py-2 cursor-pointer hover:border-teal-300 transition-colors"
                                onClick={() => openSession(s)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => e.key === "Enter" && openSession(s)}
                                title={t("common.edit")}
                              >
                                <p className="text-xs font-semibold text-navy-900 leading-tight flex items-center gap-1">
                                  {subjectName(s)}
                                  {s.locked ? <Lock className="size-3 text-amber-600" /> : null}
                                </p>
                                <p className="text-[10px] text-navy-500 mt-0.5 truncate">
                                  {mode === "class" ? (
                                    <span className="inline-flex items-center gap-0.5"><Users className="inline size-2.5" />{s.teacher_name}</span>
                                  ) : (
                                    <span className="inline-flex items-center gap-0.5"><CalendarDays className="inline size-2.5" />{s.class_name}</span>
                                  )}
                                  <span dir="ltr" className="ms-1.5">{s.start_time}–{s.end_time}</span>
                                  {s.room && <span className="ms-1.5 opacity-70">· {s.room}</span>}
                                </p>
                                <div className="hidden group-hover:flex items-center gap-0.5 mt-1">
                                  <button
                                    className="p-1 rounded hover:bg-white"
                                    onClick={(e) => { e.stopPropagation(); void toggleLock(s); }}
                                    title={s.locked ? t("ttg.unlock") : t("ttg.lock")}
                                    aria-label={s.locked ? t("ttg.unlock") : t("ttg.lock")}
                                  >
                                    {s.locked ? <LockOpen className="size-3 text-amber-600" /> : <Lock className="size-3 text-navy-500" />}
                                  </button>
                                  <button
                                    className="p-1 rounded hover:bg-white"
                                    onClick={(e) => { e.stopPropagation(); openSession(s); }}
                                    title={t("common.edit")}
                                    aria-label={t("common.edit")}
                                  >
                                    <Pencil className="size-3 text-navy-500" />
                                  </button>
                                  <button
                                    className="p-1 rounded hover:bg-white"
                                    onClick={(e) => { e.stopPropagation(); setDeleteTarget(s); }}
                                    title={t("common.delete")}
                                    aria-label={t("common.delete")}
                                  >
                                    <Trash2 className="size-3 text-rose-500" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <div className="mt-4">
        <TimetableGenerator onApplied={() => void load()} />
      </div>

      <Modal
        open={sessionOpen}
        onClose={() => setSessionOpen(false)}
        title={form.id ? t("tt.editSession") : t("tt.addSession")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSessionOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={saveSession} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("tt.class")} required>
            <Select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name} — {c.level_name}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("tt.day")} required>
            <Select value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })}>
              {weekdays.slice(0, 6).map((d, i) => (
                <option key={i + 1} value={String(i + 1)}>{d}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("tt.startTime")} required>
            <Input type="time" dir="ltr" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />
          </Field>
          <Field label={t("tt.endTime")} required>
            <Input type="time" dir="ltr" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} />
          </Field>
          <Field label={t("tt.subject")} required>
            <Select value={form.subject_id} onChange={(e) => setForm({ ...form, subject_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{subjectName(s)}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("tt.teacher")} required>
            <Select value={form.teacher_id} onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {teachers.map((tc) => (
                <option key={tc.id} value={tc.id}>{tc.name}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("tt.room")}>
            <Input value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} />
          </Field>
        </FormRow>
        {formError && (
          <p className="mt-3 text-xs text-rose-600 flex items-start gap-1.5">
            <AlertTriangle className="size-3.5 mt-0.5 shrink-0" /> {formError}
          </p>
        )}
      </Modal>

      <Modal
        open={conflictsOpen}
        onClose={() => setConflictsOpen(false)}
        title={t("tt.conflictTitle")}
        wide
        footer={<Button variant="ghost" onClick={() => setConflictsOpen(false)}>{t("common.close")}</Button>}
      >
        {!conflicts ? (
          <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : conflicts.length === 0 ? (
          <EmptyState icon={<CalendarDays className="size-6" />} title={t("tt.noConflicts")} />
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-rose-600">{t("tt.conflictsFound", { n: conflicts.length })}</p>
            <ul className="space-y-2 max-h-96 overflow-y-auto">
              {conflicts.map((c, i) => (
                <li key={i} className="rounded-xl border border-rose-100 bg-rose-50/40 p-3">
                  <div className="flex items-center gap-2 mb-2">
                    {conflictBadge(c.kind)}
                    <span className="text-[11px] text-navy-500">{weekdays[c.a.day - 1]} · <span dir="ltr">{c.a.start}</span> / <span dir="ltr">{c.b.start}</span></span>
                  </div>
                  {[c.a, c.b].map((s, j) => (
                    <p key={j} className="text-xs text-navy-700 leading-relaxed">
                      <span className="font-semibold">{subjectName(s)}</span> · {s.class_name} · {s.teacher_name}
                      {s.room ? ` · ${s.room}` : ""} — <span dir="ltr">{s.start}–{s.end}</span>
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={deleteSession}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", {
          name: deleteTarget ? `${subjectName(deleteTarget)} (${deleteTarget.class_name} · ${deleteTarget.start_time})` : "",
        })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
