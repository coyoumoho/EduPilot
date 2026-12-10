"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Download, FileUp, Printer, Pencil, Archive, IdCard, Search } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, Textarea, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface StudentRow {
  id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  gender: "male" | "female";
  birth_date: string | null;
  class_name: string | null;
  level_name: string | null;
  status: string;
  enrollment_date: string;
  parents_count: number;
}

interface Options {
  years: { id: number; name: string }[];
  classes: { id: number; name: string }[];
  levels: { id: number; name: string }[];
}

const EMPTY_FORM = {
  first_name: "", last_name: "", name_ar: "", gender: "male" as "male" | "female",
  birth_date: "", address: "", enrollment_date: new Date().toISOString().slice(0, 10),
  grade_level_id: "", class_id: "", emergency_contact_name: "", emergency_contact_phone: "",
  blood_type: "", medical_notes: "",
};

export default function StudentsPage() {
  const { t, fmtDate } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<StudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState<Options>({ years: [], classes: [], levels: [] });
  const [q, setQ] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [page, setPage] = useState(1);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<StudentRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ q, class_id: classFilter, status: statusFilter, page: String(page), page_size: "20" });
    const data = await apiGet<{ rows: StudentRow[] }>(`/api/students?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q, classFilter, statusFilter, page]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiGet<Options>("/api/academics/options").then((d) => d && setOptions({ years: d.years, classes: d.classes, levels: d.levels }));
  }, []);

  const columns: Column<StudentRow>[] = useMemo(
    () => [
      { key: "student_no", header: t("students.studentNo"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.student_no}</span>, sortValue: (r) => r.student_no },
      { key: "name", header: t("common.name"), render: (r) => (
          <div className="flex items-center gap-2.5">
            <span className="size-8 rounded-full bg-navy-100 text-navy-600 text-[11px] font-semibold flex items-center justify-center shrink-0">
              {(r.first_name[0] ?? "")}{(r.last_name[0] ?? "")}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-navy-900 truncate">{r.last_name}, {r.first_name}</p>
              {r.name_ar && <p dir="rtl" className="text-[10px] text-navy-400 truncate">{r.name_ar}</p>}
            </div>
          </div>
        ), sortValue: (r) => r.last_name },
      { key: "class", header: t("students.class"), render: (r) => <span className="text-xs">{r.class_name ?? "—"}</span>, sortValue: (r) => r.class_name ?? "" },
      { key: "gender", header: t("common.gender"), render: (r) => <span className="text-xs">{t(r.gender === "male" ? "common.male" : "common.female")}</span> },
      { key: "birth", header: t("students.birthDate"), render: (r) => <span className="text-xs">{fmtDate(r.birth_date)}</span>, sortValue: (r) => r.birth_date ?? "" },
      { key: "parents", header: t("students.linkedParents"), render: (r) => <Badge tone={r.parents_count ? "teal" : "amber"}>{r.parents_count}</Badge> },
      { key: "status", header: t("common.status"), render: (r) => <Badge tone={r.status === "active" ? "green" : "gray"}>{t(`students.status${r.status === "active" ? "Active" : r.status === "archived" ? "Archived" : r.status === "graduated" ? "Graduated" : "Transferred"}`)}</Badge> },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={() => window.open(`/print/student/${r.id}`, "_blank")} title={t("students.printProfile")}><Printer className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={() => window.open(`/print/id-card/${r.id}`, "_blank")} title={t("students.idCard")}><IdCard className="size-3.5" /></Button>
            {r.status === "active" && (
              <Button size="sm" variant="ghost" onClick={() => setArchiveTarget(r)} title={t("students.archive")}><Archive className="size-3.5 text-rose-500" /></Button>
            )}
          </div>
        ) },
    ],
    [t, fmtDate]
  );

  function openEdit(r: StudentRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      // fetch full record for the form
      apiGet<{ student: Record<string, unknown> }>(`/api/students/${r.id}`).then((d) => {
        if (!d) return;
        const s = d.student;
        setForm({
          first_name: String(s.first_name ?? ""), last_name: String(s.last_name ?? ""), name_ar: String(s.name_ar ?? ""),
          gender: (s.gender as "male" | "female") ?? "male", birth_date: String(s.birth_date ?? "").slice(0, 10),
          address: String(s.address ?? ""), enrollment_date: String(s.enrollment_date ?? "").slice(0, 10),
          grade_level_id: String(s.grade_level_id ?? ""), class_id: String(s.class_id ?? ""),
          emergency_contact_name: String(s.emergency_contact_name ?? ""), emergency_contact_phone: String(s.emergency_contact_phone ?? ""),
          blood_type: String(s.blood_type ?? ""), medical_notes: String((s as { medical_notes?: string }).medical_notes ?? ""),
        });
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setEditOpen(true);
  }

  async function save() {
    if (!form.first_name.trim() || !form.last_name.trim()) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const body: Record<string, unknown> = {
      first_name: form.first_name.trim(), last_name: form.last_name.trim(), name_ar: form.name_ar || undefined,
      gender: form.gender, birth_date: form.birth_date || undefined, address: form.address || undefined,
      enrollment_date: form.enrollment_date,
      grade_level_id: form.grade_level_id ? Number(form.grade_level_id) : undefined,
      class_id: form.class_id ? Number(form.class_id) : undefined,
      emergency_contact_name: form.emergency_contact_name || undefined,
      emergency_contact_phone: form.emergency_contact_phone || undefined,
      blood_type: form.blood_type || undefined,
      medical_notes: form.medical_notes || undefined,
    };
    const ok = await runAction(
      () => apiFetch(editing ? `/api/students/${editing.id}` : "/api/students", {
        method: editing ? "PATCH" : "POST",
        body: editing ? { ...body, baseUpdatedAt: undefined } : body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (ok) {
      setEditOpen(false);
      void load();
    }
  }

  async function importCsv(file: File) {
    const text = await file.text();
    const success = await runAction(
      () => apiFetch<{ n: number; m: number }>("/api/students/import", { method: "POST", body: { csv: text } }),
      { success: t("common.saved") }
    );
    if (success) void load();
  }

  return (
    <div>
      <PageHeader
        title={t("students.title")}
        subtitle={t("students.count", { n: rows.length })}
        actions={
          <>
            <label className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-navy-200 bg-white text-xs text-navy-700 hover:bg-navy-50 cursor-pointer">
              <FileUp className="size-3.5" /> {t("students.import")}
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); }} />
            </label>
            <Button variant="outline" size="md" onClick={() => window.open(`/api/students?format=csv&q=${encodeURIComponent(q)}&class_id=${classFilter}&status=${statusFilter}`, "_blank")}>
              <Download className="size-3.5" /> {t("students.export")}
            </Button>
            <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("students.add")}</Button>
          </>
        }
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("students.noStudents")}
          toolbar={
            <>
              <div className="relative grow max-w-xs">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
                <input
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setPage(1); }}
                  placeholder={t("students.searchPlaceholder")}
                  className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
                />
              </div>
              <Select className="w-32 text-xs h-9" value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}>
                <option value="">{t("common.allItems")}</option>
                {options.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              <Select className="w-32 text-xs h-9" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                <option value="active">{t("students.statusActive")}</option>
                <option value="all">{t("common.allItems")}</option>
                <option value="archived">{t("students.statusArchived")}</option>
              </Select>
            </>
          }
        />
      </Card>

      {/* add / edit modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("students.edit") : t("students.add")}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("common.firstName")} required>
            <Input value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
          </Field>
          <Field label={t("common.lastName")} required>
            <Input value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
          </Field>
          <Field label={t("students.arabicName")}>
            <Input dir="rtl" value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </Field>
          <Field label={t("common.gender")} required>
            <Select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as "male" | "female" })}>
              <option value="male">{t("common.male")}</option>
              <option value="female">{t("common.female")}</option>
            </Select>
          </Field>
          <Field label={t("students.birthDate")}>
            <Input type="date" value={form.birth_date} onChange={(e) => setForm({ ...form, birth_date: e.target.value })} dir="ltr" />
          </Field>
          <Field label={t("students.enrollmentDate")} required>
            <Input type="date" value={form.enrollment_date} onChange={(e) => setForm({ ...form, enrollment_date: e.target.value })} dir="ltr" />
          </Field>
          <Field label={t("students.gradeLevel")}>
            <Select value={form.grade_level_id} onChange={(e) => setForm({ ...form, grade_level_id: e.target.value, class_id: "" })}>
              <option value="">{t("common.select")}</option>
              {options.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label={t("students.class")}>
            <Select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {options.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label={t("students.emergencyName")}>
            <Input value={form.emergency_contact_name} onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })} />
          </Field>
          <Field label={t("students.emergencyPhone")}>
            <Input value={form.emergency_contact_phone} onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })} dir="ltr" />
          </Field>
          <Field label={t("students.bloodType")}>
            <Input value={form.blood_type} onChange={(e) => setForm({ ...form, blood_type: e.target.value })} />
          </Field>
          <Field label={t("common.address")} className="sm:col-span-2">
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
          <Field label={t("students.medicalNotes")} hint={t("students.medicalRestricted")} className="sm:col-span-2">
            <Textarea value={form.medical_notes} onChange={(e) => setForm({ ...form, medical_notes: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          await runAction(() => apiFetch(`/api/students/${archiveTarget.id}`, { method: "DELETE" }), { success: t("common.saved") });
          setArchiveTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: `${archiveTarget?.first_name} ${archiveTarget?.last_name}` })}
        confirmLabel={t("students.archive")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
