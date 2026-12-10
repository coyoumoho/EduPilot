"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Download, Pencil, Archive, UserPlus, Search, Trash2, Clock } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface TeacherRow {
  id: number;
  employee_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  gender: "male" | "female" | null;
  email: string | null;
  phone: string | null;
  specialization: string | null;
  hire_date: string | null;
  base_salary: number | null;
  subjects_count: number;
  classes_count: number;
  weekly_hours: number;
}

interface AssignmentRow {
  id: number;
  class_name: string;
  subject_ar: string;
  subject_fr: string;
  subject_en: string;
  year_name: string;
}

interface TeacherDetail {
  teacher: Record<string, unknown>;
  assignments: AssignmentRow[];
  workload: { weekly_hours: number; sessions: number };
  account: { id: number; username: string; active: number; last_login_at: string | null } | null;
}

interface Options {
  years: { id: number; name: string }[];
  classes: { id: number; name: string; level_name: string }[];
  subjects: { id: number; code: string; name: string }[];
}

const EMPTY_FORM = {
  first_name: "", last_name: "", name_ar: "", gender: "", email: "", phone: "",
  specialization: "", hire_date: "", base_salary: "",
};

export default function TeachersPage() {
  const { t, fmtNumber } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<TeacherRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<TeacherRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<TeacherRow | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ rows: TeacherRow[] }>(`/api/teachers?q=${encodeURIComponent(q)}&page=1&page_size=100`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q]);

  useEffect(() => { void load(); }, [load]);

  const columns: Column<TeacherRow>[] = useMemo(
    () => [
      { key: "employee_no", header: t("teachers.employeeNo"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.employee_no}</span>, sortValue: (r) => r.employee_no },
      { key: "name", header: t("common.name"), render: (r) => (
          <div className="flex items-center gap-2.5">
            <span className="size-8 rounded-full bg-teal-50 text-teal-700 text-[11px] font-semibold flex items-center justify-center shrink-0">
              {(r.first_name[0] ?? "")}{(r.last_name[0] ?? "")}
            </span>
            <div className="min-w-0">
              <p className="text-xs font-medium text-navy-900 truncate">{r.last_name}, {r.first_name}</p>
              {r.name_ar && <p dir="rtl" className="text-[10px] text-navy-400 truncate">{r.name_ar}</p>}
            </div>
          </div>
        ), sortValue: (r) => r.last_name },
      { key: "specialization", header: t("teachers.specialization"), render: (r) => <span className="text-xs text-navy-600 truncate block max-w-40">{r.specialization ?? "—"}</span>, sortValue: (r) => r.specialization ?? "" },
      { key: "assignments", header: t("teachers.assignments"), render: (r) => (
          <div className="flex items-center gap-1.5">
            <Badge tone="teal">{r.subjects_count} {t("teachers.subject")}</Badge>
            <Badge tone="navy">{r.classes_count} {t("teachers.class")}</Badge>
          </div>
        ), sortValue: (r) => r.subjects_count },
      { key: "workload", header: t("teachers.workload"), render: (r) => (
          <span className="inline-flex items-center gap-1 text-xs text-navy-700 tabular-nums">
            <Clock className="size-3.5 text-navy-400" />
            {t("teachers.hoursPerWeek", { n: fmtNumber(r.weekly_hours, 1) })}
          </span>
        ), sortValue: (r) => r.weekly_hours },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setArchiveTarget(r); }} title={t("common.archived")}><Archive className="size-3.5 text-rose-500" /></Button>
          </div>
        ) },
    ],
    [t, fmtNumber]
  );

  function openEdit(r: TeacherRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({
        first_name: r.first_name, last_name: r.last_name, name_ar: r.name_ar ?? "",
        gender: r.gender ?? "", email: r.email ?? "", phone: r.phone ?? "",
        specialization: r.specialization ?? "", hire_date: (r.hire_date ?? "").slice(0, 10),
        base_salary: r.base_salary != null ? String(r.base_salary) : "",
      });
      apiGet<TeacherDetail>(`/api/teachers/${r.id}`).then((d) => {
        if (!d) return;
        const tc = d.teacher;
        setForm((f) => ({
          ...f,
          hire_date: String(tc.hire_date ?? "").slice(0, 10) || f.hire_date,
          base_salary: tc.base_salary != null ? String(tc.base_salary) : f.base_salary,
        }));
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
    const body = {
      first_name: form.first_name.trim(), last_name: form.last_name.trim(), name_ar: form.name_ar || undefined,
      gender: form.gender || undefined, email: form.email || undefined, phone: form.phone || undefined,
      specialization: form.specialization || undefined, hire_date: form.hire_date || undefined,
      base_salary: form.base_salary ? Number(form.base_salary) : undefined,
    };
    const okSave = await runAction(
      () => apiFetch(editing ? `/api/teachers/${editing.id}` : "/api/teachers", {
        method: editing ? "PATCH" : "POST",
        body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (okSave) {
      setEditOpen(false);
      void load();
    }
  }

  return (
    <div>
      <PageHeader
        title={t("teachers.title")}
        subtitle={t("teachers.count", { n: rows.length })}
        actions={
          <>
            <Button variant="outline" size="md" onClick={() => window.open(`/api/teachers?format=csv&q=${encodeURIComponent(q)}`, "_blank")}>
              <Download className="size-3.5" /> {t("teachers.export")}
            </Button>
            <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("teachers.add")}</Button>
          </>
        }
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("teachers.noTeachers")}
          onRowClick={(r) => setDetailId(r.id)}
          toolbar={
            <div className="relative grow max-w-xs">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("teachers.searchPlaceholder")}
                className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
              />
            </div>
          }
        />
      </Card>

      {/* add / edit modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("teachers.edit") : t("teachers.add")}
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
          <Field label={t("common.gender")}>
            <Select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
              <option value="">{t("common.select")}</option>
              <option value="male">{t("common.male")}</option>
              <option value="female">{t("common.female")}</option>
            </Select>
          </Field>
          <Field label={t("common.email")}>
            <Input dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t("common.phone")}>
            <Input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label={t("teachers.specialization")}>
            <Input value={form.specialization} onChange={(e) => setForm({ ...form, specialization: e.target.value })} />
          </Field>
          <Field label={t("teachers.hireDate")}>
            <Input type="date" dir="ltr" value={form.hire_date} onChange={(e) => setForm({ ...form, hire_date: e.target.value })} />
          </Field>
          <Field label={t("teachers.baseSalary")}>
            <Input type="number" dir="ltr" min="0" step="0.01" value={form.base_salary} onChange={(e) => setForm({ ...form, base_salary: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      {/* row detail: assignments + account */}
      <TeacherDetailModal teacherId={detailId} onClose={() => setDetailId(null)} onReload={load} />

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          await runAction(() => apiFetch(`/api/teachers/${archiveTarget.id}`, { method: "DELETE" }), { success: t("common.saved") });
          setArchiveTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: `${archiveTarget?.first_name} ${archiveTarget?.last_name}` })}
        confirmLabel={t("common.archived")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}

/** Row-click detail: assignments table (add/remove), workload, teacher account. Local component (rule 11). */
function TeacherDetailModal({ teacherId, onClose, onReload }: { teacherId: number | null; onClose: () => void; onReload: () => void }) {
  const { t, fmtNumber } = useLang();
  const runAction = useAction();
  const [detail, setDetail] = useState<TeacherDetail | null>(null);
  const [options, setOptions] = useState<Options>({ years: [], classes: [], subjects: [] });
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (teacherId == null) { setDetail(null); return; }
    setDetail(null);
    apiGet<TeacherDetail>(`/api/teachers/${teacherId}`).then((d) => setDetail(d ?? null));
    apiGet<Options>("/api/academics/options").then((d) => {
      if (d) setOptions({ years: d.years, classes: d.classes, subjects: d.subjects });
    });
  }, [teacherId]);

  function refresh() {
    if (teacherId == null) return;
    apiGet<TeacherDetail>(`/api/teachers/${teacherId}`).then((d) => setDetail(d ?? null));
    onReload();
  }

  async function addAssignment() {
    if (!teacherId || !classId || !subjectId) return;
    const done = await runAction(
      () => apiFetch(`/api/teachers/${teacherId}`, {
        method: "PATCH",
        body: { action: "add_assignment", class_id: Number(classId), subject_id: Number(subjectId) },
      }),
      { success: t("common.saved") }
    );
    if (done) { setClassId(""); setSubjectId(""); refresh(); }
  }

  async function removeAssignment(assignmentId: number) {
    if (!teacherId) return;
    const done = await runAction(
      () => apiFetch(`/api/teachers/${teacherId}`, { method: "PATCH", body: { action: "remove_assignment", assignment_id: assignmentId } }),
      { success: t("common.saved") }
    );
    if (done) refresh();
  }

  async function createAccount() {
    if (!teacherId) return;
    const done = await runAction(
      () => apiFetch(`/api/teachers/${teacherId}`, {
        method: "PATCH",
        body: { action: "create_account", username: username.trim(), password },
      }),
      { success: t("teachers.accountCreated") }
    );
    if (done) {
      setUsername(""); setPassword("");
      refresh();
    }
  }

  const tc = detail?.teacher;
  return (
    <Modal open={teacherId != null} onClose={onClose} title={t("teachers.detail")} wide>
      {!tc ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-8" />)}</div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="text-sm font-semibold text-navy-900">{String(tc.first_name)} {String(tc.last_name)}</p>
            <p className="text-xs text-navy-400 font-mono">{String(tc.employee_no)}{tc.specialization ? ` · ${String(tc.specialization)}` : ""}</p>
            {Boolean(tc.email || tc.phone) && (
              <p className="text-xs text-navy-500 mt-1" dir="ltr">{String(tc.email ?? "")}{tc.email && tc.phone ? " · " : ""}{String(tc.phone ?? "")}</p>
            )}
          </div>

          {/* workload */}
          <div className="flex items-center gap-2 text-xs text-navy-700">
            <Clock className="size-3.5 text-navy-400" />
            {t("teachers.workload")}: <span className="font-semibold tabular-nums">{t("teachers.hoursPerWeek", { n: fmtNumber(detail?.workload.weekly_hours ?? 0, 1) })}</span>
          </div>

          {/* assignments */}
          <div>
            <h4 className="text-xs font-semibold text-navy-700 mb-2">{t("teachers.assignments")}</h4>
            {detail && detail.assignments.length === 0 ? (
              <p className="text-xs text-navy-400">{t("teachers.noAssignments")}</p>
            ) : (
              <ul className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-lg overflow-hidden">
                {detail?.assignments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-navy-900 truncate">{a.class_name} · {a.subject_ar}</p>
                      <p className="text-[10px] text-navy-400">{a.year_name}</p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => removeAssignment(a.id)} title={t("teachers.removeAssignment")}>
                      <Trash2 className="size-3.5 text-rose-500" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {/* add assignment */}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="grow min-w-36">
                <Field label={t("teachers.class")}>
                  <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
                    <option value="">{t("common.select")}</option>
                    {options.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
              </div>
              <div className="grow min-w-36">
                <Field label={t("teachers.subject")}>
                  <Select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                    <option value="">{t("common.select")}</option>
                    {options.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </Select>
                </Field>
              </div>
              <Button size="md" onClick={addAssignment} disabled={!classId || !subjectId}>
                <Plus className="size-3.5" /> {t("teachers.addAssignment")}
              </Button>
            </div>
          </div>

          {/* account */}
          <div>
            <h4 className="text-xs font-semibold text-navy-700 mb-2 flex items-center gap-1.5"><UserPlus className="size-3.5" /> {t("teachers.account")}</h4>
            {detail?.account ? (
              <div className="border border-[var(--color-line)] rounded-lg px-3 py-2.5 space-y-1">
                <p className="text-xs text-navy-800 font-mono">{detail.account.username}</p>
                <Badge tone={detail.account.active ? "green" : "gray"}>{detail.account.active ? t("common.active") : t("common.inactive")}</Badge>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <Field label={t("teachers.accountUsername")}>
                  <Input dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} />
                </Field>
                <Field label={t("teachers.accountPassword")}>
                  <Input dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <Button size="md" onClick={createAccount} disabled={!username.trim() || password.length < 6}>
                  <UserPlus className="size-3.5" /> {t("teachers.createAccount")}
                </Button>
              </div>
            )}
            <p className="mt-1.5 text-[11px] text-navy-400">{t("users.neverStored")}</p>
          </div>
        </div>
      )}
    </Modal>
  );
}
