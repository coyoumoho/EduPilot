"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, ChevronLeft, ChevronRight, Pencil, Plus } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, Textarea, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface HwRow {
  id: number;
  title: string;
  description: string | null;
  class_id: number;
  class_name: string;
  subject_id: number;
  subject_ar: string;
  subject_en: string;
  subject_fr: string;
  assigned_date: string;
  due_date: string;
  status: string;
  created_at: string;
  updated_at: string;
}

const LOCALE = (lang: string) => (lang === "ar" ? "ar-MA-u-nu-latn" : lang === "fr" ? "fr-MA" : "en-GB");

const EMPTY_FORM = {
  class_id: "",
  subject_id: "",
  title: "",
  description: "",
  assigned_date: new Date().toISOString().slice(0, 10),
  due_date: new Date().toISOString().slice(0, 10),
};

/** Mini month calendar (plain CSS grid) highlighting homework due dates. */
function HomeworkCalendar({ rows, lang, t }: { rows: HwRow[]; lang: "ar" | "fr" | "en"; t: (k: string, v?: Record<string, string | number>) => string }) {
  const today = new Date().toISOString().slice(0, 10);
  const [offset, setOffset] = useState(0);
  const base = new Date();
  const view = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const monthLabel = new Intl.DateTimeFormat(LOCALE(lang), { month: "long", year: "numeric" }).format(view);

  const dueByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      if (r.status !== "active") continue;
      map.set(r.due_date, (map.get(r.due_date) ?? 0) + 1);
    }
    return map;
  }, [rows]);

  // Monday-first offset of the 1st (0..6)
  const firstDow = (new Date(Date.UTC(view.getFullYear(), view.getMonth(), 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const weekdayHeader = (() => {
    const fmt = new Intl.DateTimeFormat(LOCALE(lang), { weekday: "short" });
    return [1, 2, 3, 4, 5, 6, 0].map((d) => fmt.format(new Date(2024, 0, 7 + d)));
  })();

  const cells: (string | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => {
      const d = new Date(Date.UTC(view.getFullYear(), view.getMonth(), i + 1));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    }),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div>
      <div className="flex items-center justify-between px-4 pt-4">
        <button onClick={() => setOffset((o) => o - 1)} className="p-1.5 rounded-lg hover:bg-navy-50 text-navy-500" aria-label="previous month">
          <ChevronLeft className="size-4 rtl:rotate-180" />
        </button>
        <p className="text-xs font-semibold text-navy-800">{monthLabel}</p>
        <button onClick={() => setOffset((o) => o + 1)} className="p-1.5 rounded-lg hover:bg-navy-50 text-navy-500" aria-label="next month">
          <ChevronRight className="size-4 rtl:rotate-180" />
        </button>
      </div>
      <div className="p-4">
        <div className="grid grid-cols-7 gap-1 text-center">
          {weekdayHeader.map((w, i) => (
            <span key={i} className="text-[10px] font-medium text-navy-400 py-1 truncate">{w}</span>
          ))}
          {cells.map((date, i) => {
            const count = date ? dueByDay.get(date) ?? 0 : 0;
            const isToday = date === today;
            return (
              <div
                key={i}
                className={`h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] ${
                  !date ? "opacity-0" : isToday ? "bg-navy-900 text-white font-semibold" : count ? "bg-amber-50 text-amber-700" : "text-navy-600 hover:bg-navy-50"
                }`}
                title={count ? `${count} ${t("hw.due")}` : undefined}
              >
                <span className="tabular-nums">{date ? Number(date.slice(8, 10)) : ""}</span>
                {count > 0 && <span className="size-1 rounded-full bg-amber-500" />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function HomeworkPage() {
  const { t, lang, fmtDate } = useLang();
  const runAction = useAction();

  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [subjects, setSubjects] = useState<{ id: number; code: string; name: string }[]>([]);
  const [rows, setRows] = useState<HwRow[]>([]);
  const [taught, setTaught] = useState<{ class_id: number; subject_id: number }[]>([]);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState("active");
  const [classFilter, setClassFilter] = useState("");

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<HwRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<HwRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ status: "all" });
    if (classFilter) qs.set("class_id", classFilter);
    const d = await apiGet<{ rows: HwRow[]; taught: { class_id: number; subject_id: number }[] }>(`/api/assignments?${qs.toString()}`);
    if (d) {
      setRows(d.rows ?? []);
      setTaught(d.taught ?? []);
    }
    setLoading(false);
  }, [classFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string }[]; subjects: { id: number; code: string; name: string }[] }>("/api/academics/options").then((d) => {
      if (d) {
        setClasses(d.classes);
        setSubjects(d.subjects);
      }
    });
  }, []);

  const subjectLabel = (r: HwRow) => (lang === "ar" ? r.subject_ar : lang === "fr" ? r.subject_fr : r.subject_en);
  const today = new Date().toISOString().slice(0, 10);

  const filtered = useMemo(
    () => rows.filter((r) => (statusFilter === "all" ? true : r.status === statusFilter)),
    [rows, statusFilter]
  );

  const modalSubjects = useMemo(() => {
    const cid = Number(form.class_id);
    if (!cid) return subjects;
    const mine = taught.filter((x) => x.class_id === cid);
    if (mine.length) return subjects.filter((s) => mine.some((m) => m.subject_id === s.id));
    return subjects;
  }, [form.class_id, subjects, taught]);

  function openModal(row: HwRow | null) {
    setEditing(row);
    setFormError("");
    setForm(
      row
        ? {
            class_id: String(row.class_id),
            subject_id: String(row.subject_id),
            title: row.title,
            description: row.description ?? "",
            assigned_date: row.assigned_date,
            due_date: row.due_date,
          }
        : { ...EMPTY_FORM, class_id: classFilter || String(classes[0]?.id ?? ""), subject_id: "" }
    );
    setEditOpen(true);
  }

  async function save() {
    if (!form.title.trim() || !form.class_id || !form.subject_id || !form.assigned_date || !form.due_date) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const body: Record<string, unknown> = {
      class_id: Number(form.class_id),
      subject_id: Number(form.subject_id),
      title: form.title.trim(),
      description: form.description || undefined,
      assigned_date: form.assigned_date,
      due_date: form.due_date,
    };
    if (editing) body.baseUpdatedAt = editing.updated_at;
    const success = await runAction(
      () => apiFetch(editing ? `/api/assignments/${editing.id}` : "/api/assignments", {
        method: editing ? "PATCH" : "POST",
        body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (success) {
      setEditOpen(false);
      void load();
    }
  }

  async function archive() {
    if (!archiveTarget) return;
    const okRes = await runAction(() => apiFetch(`/api/assignments/${archiveTarget.id}`, { method: "DELETE" }), { success: t("common.saved") });
    setArchiveTarget(null);
    if (okRes) void load();
  }

  const columns: Column<HwRow>[] = useMemo(
    () => [
      {
        key: "title",
        header: t("hw.titleField"),
        render: (r) => (
          <div className="min-w-0">
            <p className="text-xs font-medium text-navy-900 truncate">{r.title}</p>
            {r.description && <p className="text-[10px] text-navy-400 truncate max-w-48">{r.description}</p>}
          </div>
        ),
        sortValue: (r) => r.title,
      },
      { key: "class", header: t("students.class"), render: (r) => <span className="text-xs">{r.class_name}</span>, sortValue: (r) => r.class_name },
      { key: "subject", header: t("gr.subject"), render: (r) => <span className="text-xs">{subjectLabel(r)}</span>, sortValue: (r) => subjectLabel(r) },
      { key: "assigned", header: t("hw.assigned"), render: (r) => <span className="text-xs">{fmtDate(r.assigned_date)}</span>, sortValue: (r) => r.assigned_date },
      {
        key: "due",
        header: t("hw.due"),
        render: (r) => (
          <div className="flex items-center gap-1.5">
            <span className="text-xs">{fmtDate(r.due_date)}</span>
            {r.status === "active" && r.due_date < today && <Badge tone="red">{t("hw.overdue")}</Badge>}
            {r.status === "active" && r.due_date === today && <Badge tone="amber">{t("hw.dueToday")}</Badge>}
          </div>
        ),
        sortValue: (r) => r.due_date,
      },
      {
        key: "status",
        header: t("common.status"),
        render: (r) => <Badge tone={r.status === "active" ? "teal" : "gray"}>{t(r.status === "active" ? "hw.upcoming" : "hw.archived")}</Badge>,
        sortValue: (r) => r.status,
      },
      {
        key: "actions",
        header: t("common.actions"),
        render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => openModal(r)} title={t("common.edit")}>
              <Pencil className="size-3.5" />
            </Button>
            {r.status === "active" && (
              <Button size="sm" variant="ghost" onClick={() => setArchiveTarget(r)} title={t("hw.archive")}>
                <Archive className="size-3.5 text-rose-500" />
              </Button>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, fmtDate, lang, today]
  );

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader
        title={t("hw.title")}
        actions={<Button size="md" onClick={() => openModal(null)}><Plus className="size-3.5" /> {t("hw.add")}</Button>}
      />

      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <DataTable
            rows={filtered}
            columns={columns}
            loading={loading}
            emptyMessage={t("hw.noHomework")}
            toolbar={
              <>
                <Select className="w-32 text-xs h-9" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="active">{t("hw.upcoming")}</option>
                  <option value="archived">{t("hw.archived")}</option>
                  <option value="all">{t("common.allItems")}</option>
                </Select>
                <Select className="w-32 text-xs h-9" value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
                  <option value="">{t("common.allItems")}</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </>
            }
          />
        </Card>

        <Card>
          <CardHeader title={t("hw.calendar")} subtitle={t("hw.upcoming")} />
          <HomeworkCalendar rows={rows} lang={lang} t={t} />
        </Card>
      </div>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("hw.edit") : t("hw.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("students.class")} required>
            <Select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value, subject_id: "" })}>
              <option value="">{t("common.select")}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label={t("gr.subject")} required>
            <Select value={form.subject_id} onChange={(e) => setForm({ ...form, subject_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {modalSubjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label={t("hw.titleField")} required className="sm:col-span-2">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <Field label={t("hw.assigned")} required>
            <Input type="date" dir="ltr" value={form.assigned_date} onChange={(e) => setForm({ ...form, assigned_date: e.target.value })} />
          </Field>
          <Field label={t("hw.due")} required>
            <Input type="date" dir="ltr" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
          </Field>
          <Field label={t("common.description")} className="sm:col-span-2">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={archive}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: archiveTarget?.title ?? "" })}
        confirmLabel={t("hw.archive")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
