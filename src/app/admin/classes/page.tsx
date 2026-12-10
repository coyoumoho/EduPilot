"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Pencil, Search, Users, BookOpen, CalendarDays, Eye, Archive } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";

interface ClassRow {
  id: number;
  name: string;
  room: string | null;
  capacity: number;
  archived: number;
  level_name: string;
  year_name: string;
  homeroom_name: string | null;
  students: number;
}

interface Options {
  years: { id: number; name: string }[];
  levels: { id: number; name: string }[];
  teachers: { id: number; name: string }[];
  currentYear: number;
}

interface ClassDetail {
  class: { id: number; name: string; room: string | null; capacity: number; level_name: string; year_name: string; homeroom_name: string | null };
  students: { id: number; student_no: string; first_name: string; last_name: string; gender: string }[];
  subjects: { id: number; code: string; name_ar: string; name_fr: string; name_en: string; first_name: string; last_name: string }[];
  timetable: { id: number; day_of_week: number; start_time: string; end_time: string; subject_en: string }[];
}

const EMPTY_FORM = { name: "", grade_level_id: "", academic_year_id: "", room: "", capacity: "30", homeroom_teacher_id: "" };

export default function ClassesPage() {
  const { t, weekdayNames } = useLang();
  const weekday = weekdayNames();
  const { toast } = useApp();
  const [rows, setRows] = useState<ClassRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState<Options>({ years: [], levels: [], teachers: [], currentYear: 0 });
  const [yearFilter, setYearFilter] = useState("");
  const [q, setQ] = useState("");
  const [showArchived, setShowArchived] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<ClassRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [detail, setDetail] = useState<ClassDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<ClassRow | null>(null);

  useEffect(() => {
    apiGet<Options>("/api/academics/options").then((d) => {
      if (d) setOptions({ years: d.years, levels: d.levels, teachers: d.teachers ?? [], currentYear: d.currentYear });
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (yearFilter) qs.set("academic_year_id", yearFilter);
    else if (options.currentYear) qs.set("academic_year_id", String(options.currentYear));
    if (q) qs.set("q", q);
    if (showArchived) qs.set("archived", "1");
    const data = await apiGet<{ rows: ClassRow[] }>(`/api/classes?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [yearFilter, q, showArchived, options.currentYear]);

  useEffect(() => {
    void load();
  }, [load]);

  const columns: Column<ClassRow>[] = useMemo(
    () => [
      { key: "name", header: t("classes.name"), render: (r) => (
          <span className="text-sm font-medium text-navy-900">
            {r.name} {r.archived ? <Badge tone="gray">{t("classes.archived")}</Badge> : null}
          </span>
        ), sortValue: (r) => r.name },
      { key: "level", header: t("classes.level"), render: (r) => <span className="text-xs">{r.level_name}</span>, sortValue: (r) => r.level_name },
      { key: "room", header: t("classes.room"), render: (r) => <span className="text-xs">{r.room ?? "—"}</span>, sortValue: (r) => r.room ?? "" },
      { key: "homeroom", header: t("classes.homeroom"), render: (r) => <span className="text-xs">{r.homeroom_name ?? "—"}</span>, sortValue: (r) => r.homeroom_name ?? "" },
      { key: "students", header: t("classes.students"), render: (r) => (
          <Badge tone={r.students >= r.capacity ? "red" : "teal"}>
            {t("classes.studentCount", { n: r.students })} / {r.capacity}
          </Badge>
        ), sortValue: (r) => r.students },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => openDetail(r.id)} title={t("common.details")}><Eye className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            {!r.archived && (
              <Button size="sm" variant="ghost" onClick={() => setArchiveTarget(r)} title={t("common.archived")}><Archive className="size-3.5 text-rose-500" /></Button>
            )}
          </div>
        ) },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t]
  );

  function openEdit(r: ClassRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      const year = options.years.find((y) => y.name === r.year_name)?.id ?? "";
      const teacher = options.teachers.find((tc) => tc.name === r.homeroom_name)?.id ?? "";
      setForm({ name: r.name, grade_level_id: "", academic_year_id: String(year), room: r.room ?? "", capacity: String(r.capacity), homeroom_teacher_id: String(teacher) });
      apiGet<{ class: Record<string, unknown> }>(`/api/classes/${r.id}`).then((d) => {
        if (!d) return;
        const c = d.class;
        setForm((f) => ({
          ...f,
          grade_level_id: String(c.grade_level_id ?? ""),
          homeroom_teacher_id: String(c.homeroom_teacher_id ?? ""),
        }));
      });
    } else {
      setForm({ ...EMPTY_FORM, academic_year_id: options.currentYear ? String(options.currentYear) : "" });
    }
    setEditOpen(true);
  }

  function openDetail(id: number) {
    setDetail(null);
    setDetailLoading(true);
    apiGet<ClassDetail>(`/api/classes/${id}`).then((d) => {
      setDetail(d ?? null);
      setDetailLoading(false);
    });
  }

  async function save() {
    if (!form.name.trim() || !form.grade_level_id || !form.academic_year_id) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    try {
      await apiFetch(editing ? `/api/classes/${editing.id}` : "/api/classes", {
        method: editing ? "PATCH" : "POST",
        body: {
          name: form.name.trim(),
          grade_level_id: Number(form.grade_level_id),
          academic_year_id: Number(form.academic_year_id),
          room: form.room.trim() || undefined,
          capacity: Number(form.capacity) || 30,
          homeroom_teacher_id: form.homeroom_teacher_id ? Number(form.homeroom_teacher_id) : undefined,
        },
      });
      toast("success", t("common.saved"));
      setEditOpen(false);
      void load();
    } catch (e) {
      if (e instanceof ApiError) toast("error", e.code === "duplicate" ? t("classes.duplicate") : e.message);
      else toast("error", t("common.error"));
    }
    setSaving(false);
  }

  return (
    <div>
      <PageHeader
        title={t("classes.title")}
        subtitle={t("classes.count", { n: rows.length })}
        actions={
          <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("classes.add")}</Button>
        }
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("classes.noClasses")}
          toolbar={
            <>
              <div className="relative grow max-w-xs">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t("classes.searchPlaceholder")}
                  className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
                />
              </div>
              <Select className="w-36 text-xs h-9" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
                <option value="">{t("common.schoolYear")}</option>
                {options.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
              </Select>
              <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-navy-200 text-xs text-navy-700 cursor-pointer">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-teal-600" />
                {t("classes.showArchived")}
              </label>
            </>
          }
        />
      </Card>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("classes.edit") : t("classes.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("classes.name")} required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("classes.level")} required>
            <Select value={form.grade_level_id} onChange={(e) => setForm({ ...form, grade_level_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {options.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label={t("classes.year")} required>
            <Select value={form.academic_year_id} onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {options.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </Select>
          </Field>
          <Field label={t("classes.room")}>
            <Input value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} />
          </Field>
          <Field label={t("classes.capacity")}>
            <Input type="number" min={1} dir="ltr" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          </Field>
          <Field label={t("classes.homeroom")}>
            <Select value={form.homeroom_teacher_id} onChange={(e) => setForm({ ...form, homeroom_teacher_id: e.target.value })}>
              <option value="">{t("common.none")}</option>
              {options.teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.name}</option>)}
            </Select>
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <Modal
        open={detailLoading || !!detail}
        onClose={() => setDetail(null)}
        title={detail ? `${t("classes.detail")} — ${detail.class.name}` : t("common.loading")}
        wide
        footer={<Button variant="ghost" onClick={() => setDetail(null)}>{t("common.close")}</Button>}
      >
        {!detail ? (
          <div className="space-y-2">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-8" />)}</div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-navy-500">
              <Badge tone="navy">{detail.class.level_name}</Badge>
              <Badge tone="teal">{detail.class.year_name}</Badge>
              {detail.class.room && <Badge tone="gray">{t("classes.room")}: {detail.class.room}</Badge>}
              <Badge tone="amber">{t("classes.studentCount", { n: detail.students.length })}</Badge>
            </div>

            <section>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy-800 mb-2">
                <Users className="size-3.5" /> {t("classes.students")}
              </h4>
              {detail.students.length === 0 ? (
                <p className="text-xs text-navy-400">{t("classes.noStudents")}</p>
              ) : (
                <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--color-line)] divide-y divide-[var(--color-line)]">
                  {detail.students.map((s, i) => (
                    <div key={s.id} className="flex items-center gap-3 px-3 py-2 text-xs">
                      <span className="w-6 text-navy-300 tabular-nums">{i + 1}</span>
                      <span className="font-mono text-[11px] text-navy-400">{s.student_no}</span>
                      <span className="font-medium text-navy-900">{s.last_name}, {s.first_name}</span>
                      <span className="ms-auto text-navy-400">{t(s.gender === "male" ? "common.male" : "common.female")}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy-800 mb-2">
                <BookOpen className="size-3.5" /> {t("classes.subjectsTaught")}
              </h4>
              {detail.subjects.length === 0 ? (
                <p className="text-xs text-navy-400">{t("subjects.noSubjects")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {detail.subjects.map((s) => (
                    <Badge key={s.id} tone="sky">{s.name_en} · {s.last_name} {s.first_name}</Badge>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h4 className="flex items-center gap-1.5 text-xs font-semibold text-navy-800 mb-2">
                <CalendarDays className="size-3.5" /> {t("tt.weekly")}
              </h4>
              {detail.timetable.length === 0 ? (
                <p className="text-xs text-navy-400">{t("tt.noSessions")}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 text-[11px] text-navy-600">
                  {detail.timetable.map((s) => (
                    <span key={s.id} className="px-2 py-1 rounded-md bg-navy-50">
                      {weekday[s.day_of_week - 1]} · {s.start_time}–{s.end_time} · {s.subject_en}
                    </span>
                  ))}
                </div>
              )}
              <Link
                href={`/admin/timetable?class_id=${detail.class.id}`}
                className="mt-3 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-navy-200 bg-white text-xs text-navy-800 hover:bg-navy-50"
              >
                <CalendarDays className="size-3.5" /> {t("classes.viewTimetable")}
              </Link>
            </section>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          try {
            await apiFetch(`/api/classes/${archiveTarget.id}`, { method: "DELETE" });
            toast("success", t("common.saved"));
          } catch (e) {
            if (e instanceof ApiError) toast("error", e.message);
            else toast("error", t("common.error"));
          }
          setArchiveTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: archiveTarget?.name ?? "" })}
        confirmLabel={t("common.archived")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
