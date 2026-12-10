"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, MessageSquarePlus, Users } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader, EmptyState } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, Select, Textarea, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface ObsRow {
  id: number;
  student_id: number;
  student_no: string;
  student_name: string;
  class_name: string | null;
  teacher_name: string;
  subject_id: number | null;
  subject_ar: string | null;
  subject_en: string | null;
  subject_fr: string | null;
  date: string;
  category: "positive" | "concern" | "neutral";
  note: string;
  visible_to_parent: number;
  created_at: string;
}

interface StudentLite {
  id: number;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  student_no: string;
}

const CATEGORY_TONE = { positive: "green", concern: "red", neutral: "gray" } as const;
const CATEGORY_KEY = { positive: "obs.positive", concern: "obs.concern", neutral: "obs.neutral" } as const;

export default function ObservationsPage() {
  const { t, lang, fmtDate } = useLang();
  const runAction = useAction();

  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [subjects, setSubjects] = useState<{ id: number; code: string; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [students, setStudents] = useState<StudentLite[]>([]);
  const [studentId, setStudentId] = useState("");
  const [rows, setRows] = useState<ObsRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({ student_id: "", subject_id: "", category: "positive", note: "", visible: true });

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string }[]; subjects: { id: number; code: string; name: string }[] }>("/api/academics/options").then((d) => {
      if (d) {
        setClasses(d.classes);
        setSubjects(d.subjects);
        if (d.classes.length) setClassId(String(d.classes[0].id));
      }
    });
  }, []);

  // roster of the selected class
  useEffect(() => {
    if (!classId) {
      setStudents([]);
      return;
    }
    setStudentId("");
    apiGet<{ rows: StudentLite[] }>(`/api/students?class_id=${classId}&status=active&page_size=100`).then((d) => {
      setStudents(d?.rows ?? []);
    });
  }, [classId]);

  const load = useCallback(async () => {
    if (!classId) {
      setRows([]);
      return;
    }
    setLoading(true);
    const qs = new URLSearchParams({ class_id: classId, limit: "100" });
    if (studentId) qs.set("student_id", studentId);
    const d = await apiGet<{ rows: ObsRow[] }>(`/api/observations?${qs.toString()}`);
    setRows(d?.rows ?? []);
    setLoading(false);
  }, [classId, studentId]);

  useEffect(() => {
    void load();
  }, [load]);

  function openAdd() {
    setFormError("");
    setForm({ student_id: studentId, subject_id: "", category: "positive", note: "", visible: true });
    setAddOpen(true);
  }

  async function save() {
    if (!form.student_id || !form.note.trim()) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const success = await runAction(
      () =>
        apiFetch("/api/observations", {
          method: "POST",
          body: {
            student_id: Number(form.student_id),
            subject_id: form.subject_id ? Number(form.subject_id) : undefined,
            category: form.category,
            note: form.note.trim(),
            visible_to_parent: form.visible,
          },
        }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (success) {
      setAddOpen(false);
      void load();
    }
  }

  const columns: Column<ObsRow>[] = [
    {
      key: "student",
      header: t("att.student"),
      render: (r) => (
        <div className="min-w-0">
          <p className="text-xs font-medium text-navy-900 truncate">{r.student_name}</p>
          <p className="text-[10px] text-navy-400">{r.class_name}</p>
        </div>
      ),
      sortValue: (r) => r.student_name,
    },
    {
      key: "category",
      header: t("obs.category"),
      render: (r) => <Badge tone={CATEGORY_TONE[r.category]}>{t(CATEGORY_KEY[r.category])}</Badge>,
      sortValue: (r) => r.category,
    },
    {
      key: "note",
      header: t("obs.note"),
      render: (r) => <p className="text-xs text-navy-700 max-w-72 truncate">{r.note}</p>,
    },
    {
      key: "subject",
      header: t("gr.subject"),
      render: (r) => <span className="text-xs">{r.subject_id ? (lang === "ar" ? r.subject_ar : lang === "fr" ? r.subject_fr : r.subject_en) : "—"}</span>,
    },
    { key: "by", header: t("audit.user"), render: (r) => <span className="text-xs">{t("obs.by", { teacher: r.teacher_name })}</span> },
    {
      key: "visible",
      header: t("obs.visibleToParent"),
      render: (r) => (r.visible_to_parent ? <Eye className="size-3.5 text-emerald-600" /> : <EyeOff className="size-3.5 text-navy-300" />),
    },
    { key: "date", header: t("common.date"), render: (r) => <span className="text-xs">{fmtDate(r.date)}</span>, sortValue: (r) => r.date },
  ];

  const selectedStudent = students.find((s) => String(s.id) === studentId);

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader
        title={t("obs.title")}
        actions={
          <Button size="md" onClick={openAdd} disabled={!students.length}>
            <MessageSquarePlus className="size-3.5" /> {t("obs.add")}
          </Button>
        }
      />

      <Card>
        <div className="p-4 flex flex-wrap items-end gap-3">
          <Field label={t("students.class")} className="w-40">
            <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">{t("common.select")}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label={t("att.student")} className="w-52">
            <Select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="">{t("common.allItems")}</option>
              {students.map((s) => <option key={s.id} value={s.id}>{`${s.last_name}, ${s.first_name}`}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      <Card>
        {loading ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-10" />)}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<Users className="size-6" />} title={selectedStudent ? t("obs.noObservations") : t("att.selectClassFirst")} />
        ) : (
          <DataTable rows={rows} columns={columns} emptyMessage={t("obs.noObservations")} pageSize={12} />
        )}
      </Card>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={t("obs.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setAddOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("att.student")} required className="sm:col-span-2">
            <Select value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {students.map((s) => <option key={s.id} value={s.id}>{`${s.last_name}, ${s.first_name}`}</option>)}
            </Select>
          </Field>
          <Field label={t("gr.subject")}>
            <Select value={form.subject_id} onChange={(e) => setForm({ ...form, subject_id: e.target.value })}>
              <option value="">{t("common.none")}</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label={t("obs.category")} required>
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="positive">{t("obs.positive")}</option>
              <option value="concern">{t("obs.concern")}</option>
              <option value="neutral">{t("obs.neutral")}</option>
            </Select>
          </Field>
          <Field label={t("obs.note")} required className="sm:col-span-2">
            <Textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <Field label={t("obs.visibleToParent")} className="sm:col-span-2">
            <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-navy-700">
              <input
                type="checkbox"
                checked={form.visible}
                onChange={(e) => setForm({ ...form, visible: e.target.checked })}
                className="size-4 rounded border-navy-300 accent-teal-600"
              />
              {t("obs.visibleToParent")}
            </label>
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>
    </div>
  );
}
