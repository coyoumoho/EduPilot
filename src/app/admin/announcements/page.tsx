"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Megaphone } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, type Tone } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, Textarea, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

interface AnnouncementRow {
  id: number;
  title: string;
  body: string;
  audience: "all" | "parents" | "teachers" | "staff" | "class";
  class_id: number | null;
  class_name: string | null;
  priority: "normal" | "urgent";
  author_name: string | null;
  publish_date: string;
  expiry_date: string | null;
  expired?: number;
}

const AUDIENCE_KEY: Record<string, string> = {
  all: "ann.audAll", parents: "ann.audParents", teachers: "ann.audTeachers", staff: "ann.audStaff", class: "ann.audClass",
};
const AUDIENCE_TONE: Record<string, Tone> = { all: "navy", parents: "teal", teachers: "violet", staff: "gray", class: "sky" };

const EMPTY_FORM = {
  title: "",
  body: "",
  audience: "all" as AnnouncementRow["audience"],
  class_id: "",
  priority: "normal" as AnnouncementRow["priority"],
  publish_date: new Date().toISOString().slice(0, 10),
  expiry_date: "",
};

export default function AdminAnnouncementsPage() {
  const { t, fmtDate } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [audienceFilter, setAudienceFilter] = useState("");
  const [showExpired, setShowExpired] = useState(false);
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<AnnouncementRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AnnouncementRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ page: "1", limit: "100" });
    if (audienceFilter) qs.set("audience", audienceFilter);
    if (showExpired) qs.set("all", "1");
    const data = await apiGet<{ rows: AnnouncementRow[] }>(`/api/announcements?${qs.toString()}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [audienceFilter, showExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => {
      if (d) setClasses(d.classes ?? []);
    });
  }, []);

  const columns = useMemo<Column<AnnouncementRow>[]>(
    () => [
      { key: "title", header: t("ann.title"), render: (r) => <span className="text-xs font-medium text-navy-900">{r.title}</span>, sortValue: (r) => r.title },
      { key: "audience", header: t("ann.audience"), render: (r) => <Badge tone={AUDIENCE_TONE[r.audience] ?? "gray"}>{t(AUDIENCE_KEY[r.audience] ?? "") || r.audience}</Badge>, sortValue: (r) => r.audience },
      { key: "class", header: t("ann.targetClass"), render: (r) => <span className="text-xs">{r.class_name ?? "—"}</span>, sortValue: (r) => r.class_name ?? "" },
      {
        key: "priority", header: t("ann.priority"),
        render: (r) => (r.priority === "urgent" ? <Badge tone="red">{t("ann.urgent")}</Badge> : <Badge tone="gray">{t("ann.normal")}</Badge>),
        sortValue: (r) => r.priority,
      },
      { key: "publish", header: t("ann.publishDate"), render: (r) => <span className="text-xs">{fmtDate(r.publish_date)}</span>, sortValue: (r) => r.publish_date },
      {
        key: "expiry", header: t("ann.expiry"),
        render: (r) =>
          r.expiry_date ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="text-xs">{fmtDate(r.expiry_date)}</span>
              {r.expired ? <Badge tone="gray">{t("ann.expired")}</Badge> : null}
            </span>
          ) : (
            <span className="text-xs text-navy-300">—</span>
          ),
        sortValue: (r) => r.expiry_date ?? "",
      },
      { key: "author", header: t("ann.author"), render: (r) => <span className="text-xs text-navy-600">{r.author_name ?? "—"}</span>, sortValue: (r) => r.author_name ?? "" },
      {
        key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(r)} title={t("common.delete")}><Trash2 className="size-3.5 text-rose-500" /></Button>
          </div>
        ),
      },
    ],
    [t, fmtDate]
  );

  function openEdit(r: AnnouncementRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({
        title: r.title,
        body: r.body,
        audience: r.audience,
        class_id: r.class_id ? String(r.class_id) : "",
        priority: r.priority,
        publish_date: r.publish_date.slice(0, 10),
        expiry_date: r.expiry_date ? r.expiry_date.slice(0, 10) : "",
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setEditOpen(true);
  }

  async function save() {
    if (!form.title.trim() || !form.body.trim() || !form.publish_date) {
      setFormError(t("common.validation"));
      return;
    }
    if (form.audience === "class" && !form.class_id) {
      setFormError(t("ann.classRequired"));
      return;
    }
    setSaving(true);
    const body: Record<string, unknown> = {
      title: form.title.trim(),
      body: form.body.trim(),
      audience: form.audience,
      class_id: form.audience === "class" ? Number(form.class_id) : null,
      priority: form.priority,
      publish_date: form.publish_date,
      expiry_date: form.expiry_date || undefined,
    };
    const okDone = await runAction(
      () => apiFetch(editing ? `/api/announcements/${editing.id}` : "/api/announcements", {
        method: editing ? "PATCH" : "POST",
        body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (okDone) {
      setEditOpen(false);
      void load();
    }
  }

  return (
    <div>
      <PageHeader
        title={t("ann.title")}
        subtitle={t("common.results", { n: rows.length })}
        actions={
          <Button size="md" onClick={() => openEdit(null)}>
            <Plus className="size-3.5" /> {t("ann.new")}
          </Button>
        }
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("ann.noAnnouncements")}
          pageSize={10}
          toolbar={
            <>
              <div className="flex items-center gap-1.5 text-xs text-navy-500">
                <Megaphone className="size-3.5 text-navy-300" />
                <span>{t("common.results", { n: rows.length })}</span>
              </div>
              <Select className="w-36 text-xs h-9" value={audienceFilter} onChange={(e) => setAudienceFilter(e.target.value)}>
                <option value="">{t("common.allItems")}</option>
                {Object.entries(AUDIENCE_KEY).map(([value, key]) => (
                  <option key={value} value={value}>{t(key)}</option>
                ))}
              </Select>
              <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-navy-200 bg-white text-xs text-navy-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="accent-teal-600"
                  checked={showExpired}
                  onChange={(e) => setShowExpired(e.target.checked)}
                />
                {t("ann.showExpired")}
              </label>
            </>
          }
        />
      </Card>

      {/* create / edit modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("ann.edit") : t("ann.new")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("ann.title")} required className="sm:col-span-2">
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </Field>
          <Field label={t("ann.body")} required className="sm:col-span-2">
            <Textarea rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </Field>
          <Field label={t("ann.audience")} required>
            <Select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value as AnnouncementRow["audience"], class_id: "" })}>
              {Object.entries(AUDIENCE_KEY).map(([value, key]) => (
                <option key={value} value={value}>{t(key)}</option>
              ))}
            </Select>
          </Field>
          <Field label={t("ann.targetClass")} hint={form.audience === "class" ? t("common.required") : undefined}>
            <Select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value })} disabled={form.audience !== "class"}>
              <option value="">{t("common.select")}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label={t("ann.priority")} required>
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as AnnouncementRow["priority"] })}>
              <option value="normal">{t("ann.normal")}</option>
              <option value="urgent">{t("ann.urgent")}</option>
            </Select>
          </Field>
          <Field label={t("ann.publishDate")} required>
            <Input type="date" dir="ltr" value={form.publish_date} onChange={(e) => setForm({ ...form, publish_date: e.target.value })} />
          </Field>
          <Field label={t("ann.expiry")} hint={t("common.optional")} className="sm:col-span-2">
            <Input type="date" dir="ltr" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await runAction(() => apiFetch(`/api/announcements/${deleteTarget.id}`, { method: "DELETE" }), { success: t("common.deleted") });
          setDeleteTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: deleteTarget?.title ?? "" })}
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
