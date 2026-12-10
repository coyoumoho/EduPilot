"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet, ApiError } from "@/lib/offline";

interface SubjectRow {
  id: number;
  code: string;
  name_en: string;
  name_fr: string;
  name_ar: string;
  coefficient: number;
  grades_count: number;
  assignments_count: number;
  ta_count: number;
  tt_count: number;
}

const EMPTY_FORM = { code: "", name_en: "", name_fr: "", name_ar: "", coefficient: "1" };

export default function SubjectsPage() {
  const { t, lang, fmtNumber } = useLang();
  const { toast } = useApp();
  const [rows, setRows] = useState<SubjectRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<SubjectRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SubjectRow | null>(null);
  const [deleteError, setDeleteError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ rows: SubjectRow[] }>("/api/subjects");
    setRows(data?.rows ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const subjectName = (r: { name_ar: string; name_fr: string; name_en: string }) =>
    lang === "ar" ? r.name_ar : lang === "fr" ? r.name_fr : r.name_en;

  const columns: Column<SubjectRow>[] = useMemo(
    () => [
      { key: "code", header: t("subjects.code"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.code}</span>, sortValue: (r) => r.code },
      { key: "name", header: t("common.name"), render: (r) => (
          <div className="min-w-0">
            <p className="text-xs font-medium text-navy-900">{subjectName(r)}</p>
            <p className="text-[10px] text-navy-400 truncate">{r.name_en} · {r.name_fr} · <span dir="rtl">{r.name_ar}</span></p>
          </div>
        ), sortValue: (r) => r.name_en },
      { key: "coefficient", header: t("subjects.coefficient"), render: (r) => (
          <Badge tone="navy">×{fmtNumber(r.coefficient, r.coefficient % 1 ? 1 : 0)}</Badge>
        ), sortValue: (r) => r.coefficient },
      { key: "usage", header: t("teachers.assignments"), render: (r) => (
          <span className="text-[11px] text-navy-400 tabular-nums">
            {r.ta_count + r.tt_count + r.grades_count + r.assignments_count > 0 ? `${r.ta_count} · ${r.tt_count}` : "—"}
          </span>
        ), sortValue: (r) => r.ta_count },
      { key: "actions", header: t("common.actions"), render: (r) => {
          const inUse = r.grades_count + r.assignments_count + r.ta_count + r.tt_count > 0;
          return (
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={inUse}
                onClick={() => { setDeleteTarget(r); setDeleteError(""); }}
                title={inUse ? t("subjects.inUse") : t("common.delete")}
              >
                <Trash2 className={`size-3.5 ${inUse ? "text-navy-200" : "text-rose-500"}`} />
              </Button>
            </div>
          );
        } },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, lang]
  );

  function openEdit(r: SubjectRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({ code: r.code, name_en: r.name_en, name_fr: r.name_fr, name_ar: r.name_ar, coefficient: String(r.coefficient) });
    } else {
      setForm(EMPTY_FORM);
    }
    setEditOpen(true);
  }

  async function save() {
    const coef = Number(form.coefficient);
    if (!form.code.trim() || !form.name_en.trim() || !form.name_fr.trim() || !form.name_ar.trim() || !Number.isFinite(coef) || coef <= 0) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    try {
      await apiFetch(editing ? `/api/subjects/${editing.id}` : "/api/subjects", {
        method: editing ? "PATCH" : "POST",
        body: {
          code: form.code.trim(),
          name_en: form.name_en.trim(),
          name_fr: form.name_fr.trim(),
          name_ar: form.name_ar.trim(),
          coefficient: coef,
        },
      });
      toast("success", t("common.saved"));
      setEditOpen(false);
      void load();
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === "duplicate") toast("error", t("subjects.codeExists"));
        else toast("error", e.message);
      } else toast("error", t("common.error"));
    }
    setSaving(false);
  }

  async function doDelete() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/subjects/${deleteTarget.id}`, { method: "DELETE" });
      toast("success", t("common.deleted"));
      setDeleteTarget(null);
      void load();
    } catch (e) {
      if (e instanceof ApiError && e.code === "in_use") {
        setDeleteError(t("subjects.inUse"));
      } else {
        setDeleteError(e instanceof ApiError ? e.message : t("common.error"));
      }
    }
  }

  return (
    <div>
      <PageHeader
        title={t("subjects.title")}
        subtitle={t("subjects.count", { n: rows.length })}
        actions={<Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("subjects.add")}</Button>}
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("subjects.noSubjects")}
        />
      </Card>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("subjects.edit") : t("subjects.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("subjects.code")} required>
            <Input dir="ltr" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          </Field>
          <Field label={t("subjects.coefficient")} required hint="> 0">
            <Input type="number" min={0.5} step={0.5} dir="ltr" value={form.coefficient} onChange={(e) => setForm({ ...form, coefficient: e.target.value })} />
          </Field>
          <Field label={t("subjects.nameEn")} required>
            <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} />
          </Field>
          <Field label={t("subjects.nameFr")} required>
            <Input value={form.name_fr} onChange={(e) => setForm({ ...form, name_fr: e.target.value })} />
          </Field>
          <Field label={t("subjects.nameAr")} required className="sm:col-span-2">
            <Input dir="rtl" value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={doDelete}
        title={t("common.confirmTitle")}
        message={deleteError || t("common.confirmDelete", { name: deleteTarget ? `${subjectName(deleteTarget)} (${deleteTarget.code})` : "" })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
