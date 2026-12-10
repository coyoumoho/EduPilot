"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Download, Pencil, Archive, UserPlus, Search, Link2, Unlink } from "lucide-react";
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

interface ChildRef {
  parent_id: number;
  student_id: number;
  name: string;
  class_name: string | null;
}

interface ParentRow {
  id: number;
  code: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  relationship: string;
  phone: string | null;
  phone_2: string | null;
  email: string | null;
  children_count: number;
  children: ChildRef[];
}

interface ChildDetail {
  student_id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  class_name: string | null;
  is_primary: number;
  financial_responsibility: number;
}

interface ParentDetail {
  parent: Record<string, unknown>;
  children: ChildDetail[];
  account: { id: number; username: string; active: number; last_login_at: string | null } | null;
}

interface StudentOption {
  id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  class_name: string | null;
}

const EMPTY_FORM = {
  first_name: "", last_name: "", name_ar: "", relationship: "father",
  phone: "", phone_2: "", email: "", address: "", occupation: "", national_id: "",
};

export default function ParentsPage() {
  const { t } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<ParentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<ParentRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<ParentRow | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ rows: ParentRow[] }>(`/api/parents?q=${encodeURIComponent(q)}&page=1&page_size=100`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q]);

  useEffect(() => { void load(); }, [load]);

  const columns: Column<ParentRow>[] = useMemo(
    () => [
      { key: "code", header: t("parents.code"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.code}</span>, sortValue: (r) => r.code },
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
      { key: "relationship", header: t("parents.relationship"), render: (r) => (
          <Badge tone={r.relationship === "guardian" ? "violet" : "teal"}>{t(`parents.${r.relationship}`)}</Badge>
        ), sortValue: (r) => r.relationship },
      { key: "phone", header: t("common.phone"), render: (r) => <span dir="ltr" className="text-xs tabular-nums text-navy-700">{r.phone ?? "—"}</span>, sortValue: (r) => r.phone ?? "" },
      { key: "children", header: t("parents.children"), render: (r) => (
          <div className="flex flex-wrap items-center gap-1 max-w-xs">
            {r.children_count === 0 && <span className="text-xs text-navy-300">{t("parents.noChildren")}</span>}
            {r.children.slice(0, 2).map((c) => (
              <Badge key={c.student_id} tone="gray" className="max-w-[11rem]">
                <span className="truncate">{c.name}</span>
                {c.class_name && <span className="text-navy-400">· {c.class_name}</span>}
              </Badge>
            ))}
            {r.children_count > 2 && <Badge tone="navy">+{r.children_count - 2}</Badge>}
          </div>
        ), sortValue: (r) => r.children_count },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); openEdit(r); }} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setArchiveTarget(r); }} title={t("common.archived")}><Archive className="size-3.5 text-rose-500" /></Button>
          </div>
        ) },
    ],
    [t]
  );

  function openEdit(r: ParentRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({
        first_name: r.first_name, last_name: r.last_name, name_ar: r.name_ar ?? "", relationship: r.relationship,
        phone: r.phone ?? "", phone_2: r.phone_2 ?? "", email: r.email ?? "",
        address: "", occupation: "", national_id: "",
      });
      apiGet<ParentDetail>(`/api/parents/${r.id}`).then((d) => {
        if (!d) return;
        const p = d.parent;
        setForm((f) => ({
          ...f,
          address: String(p.address ?? ""), occupation: String(p.occupation ?? ""), national_id: String(p.national_id ?? ""),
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
      relationship: form.relationship, phone: form.phone || undefined, phone_2: form.phone_2 || undefined,
      email: form.email || undefined, address: form.address || undefined,
      occupation: form.occupation || undefined, national_id: form.national_id || undefined,
    };
    const okSave = await runAction(
      () => apiFetch(editing ? `/api/parents/${editing.id}` : "/api/parents", {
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
        title={t("parents.title")}
        subtitle={t("parents.count", { n: rows.length })}
        actions={
          <>
            <Button variant="outline" size="md" onClick={() => window.open(`/api/parents?format=csv&q=${encodeURIComponent(q)}`, "_blank")}>
              <Download className="size-3.5" /> {t("parents.export")}
            </Button>
            <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("parents.add")}</Button>
          </>
        }
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("parents.noParents")}
          onRowClick={(r) => setDetailId(r.id)}
          toolbar={
            <div className="relative grow max-w-xs">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("parents.searchPlaceholder")}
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
        title={editing ? t("parents.edit") : t("parents.add")}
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
          <Field label={t("parents.relationship")} required>
            <Select value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })}>
              <option value="father">{t("parents.father")}</option>
              <option value="mother">{t("parents.mother")}</option>
              <option value="guardian">{t("parents.guardian")}</option>
            </Select>
          </Field>
          <Field label={t("common.phone")}>
            <Input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label={t("parents.phone2")}>
            <Input dir="ltr" value={form.phone_2} onChange={(e) => setForm({ ...form, phone_2: e.target.value })} />
          </Field>
          <Field label={t("common.email")}>
            <Input dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label={t("parents.occupation")}>
            <Input value={form.occupation} onChange={(e) => setForm({ ...form, occupation: e.target.value })} />
          </Field>
          <Field label={t("parents.nationalId")}>
            <Input dir="ltr" value={form.national_id} onChange={(e) => setForm({ ...form, national_id: e.target.value })} />
          </Field>
          <Field label={t("common.address")} className="sm:col-span-2">
            <Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      {/* row detail: children + account */}
      <ParentDetailModal
        parentId={detailId}
        onClose={() => setDetailId(null)}
        onReload={load}
      />

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          await runAction(() => apiFetch(`/api/parents/${archiveTarget.id}`, { method: "DELETE" }), { success: t("common.saved") });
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

/** Row-click detail: children links, link/unlink, parent account. Local component (rule 11). */
function ParentDetailModal({ parentId, onClose, onReload }: { parentId: number | null; onClose: () => void; onReload: () => void }) {
  const { t } = useLang();
  const runAction = useAction();
  const [detail, setDetail] = useState<ParentDetail | null>(null);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [linkStudent, setLinkStudent] = useState("");
  const [linkPrimary, setLinkPrimary] = useState(true);
  const [linkFinancial, setLinkFinancial] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  useEffect(() => {
    if (parentId == null) { setDetail(null); return; }
    setDetail(null);
    apiGet<ParentDetail>(`/api/parents/${parentId}`).then((d) => setDetail(d ?? null));
    apiGet<{ rows: StudentOption[] }>("/api/students?status=active&page=1&page_size=100").then((d) => setStudents(d?.rows ?? []));
  }, [parentId]);

  function refresh() {
    if (parentId == null) return;
    apiGet<ParentDetail>(`/api/parents/${parentId}`).then((d) => setDetail(d ?? null));
    onReload();
  }

  async function link() {
    if (!parentId || !linkStudent) return;
    const done = await runAction(
      () => apiFetch(`/api/parents/${parentId}`, {
        method: "PATCH",
        body: { action: "link_student", student_id: Number(linkStudent), is_primary: linkPrimary, financial_responsibility: linkFinancial },
      }),
      { success: t("common.saved") }
    );
    if (done) {
      setLinkStudent("");
      refresh();
    }
  }

  async function unlink(studentId: number) {
    if (!parentId) return;
    const done = await runAction(
      () => apiFetch(`/api/parents/${parentId}`, { method: "PATCH", body: { action: "unlink_student", student_id: studentId } }),
      { success: t("common.saved") }
    );
    if (done) refresh();
  }

  async function createAccount() {
    if (!parentId) return;
    const done = await runAction(
      () => apiFetch(`/api/parents/${parentId}`, {
        method: "PATCH",
        body: { action: "create_account", username: username.trim(), password },
      }),
      { success: t("parents.accountCreated") }
    );
    if (done) {
      setUsername(""); setPassword("");
      refresh();
    }
  }

  const p = detail?.parent;
  return (
    <Modal open={parentId != null} onClose={onClose} title={t("parents.detail")} wide>
      {!p ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-8" />)}</div>
      ) : (
        <div className="space-y-5">
          <div>
            <p className="text-sm font-semibold text-navy-900">{String(p.first_name)} {String(p.last_name)}</p>
            <p className="text-xs text-navy-400 font-mono">{String(p.code)} · {t(`parents.${String(p.relationship)}`)}</p>
            {Boolean(p.phone || p.email) && (
              <p className="text-xs text-navy-500 mt-1" dir="ltr">{String(p.phone ?? "")}{p.phone && p.email ? " · " : ""}{String(p.email ?? "")}</p>
            )}
          </div>

          {/* children */}
          <div>
            <h4 className="text-xs font-semibold text-navy-700 mb-2 flex items-center gap-1.5"><Link2 className="size-3.5" /> {t("parents.children")}</h4>
            {detail && detail.children.length === 0 ? (
              <p className="text-xs text-navy-400">{t("parents.noChildren")}</p>
            ) : (
              <ul className="divide-y divide-[var(--color-line)] border border-[var(--color-line)] rounded-lg overflow-hidden">
                {detail?.children.map((c) => (
                  <li key={c.student_id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-navy-900 truncate">{c.first_name} {c.last_name}</p>
                      <p className="text-[10px] text-navy-400 font-mono">{c.student_no}{c.class_name ? ` · ${c.class_name}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {c.is_primary === 1 && <Badge tone="teal">{t("parents.primary")}</Badge>}
                      {c.financial_responsibility === 1 && <Badge tone="amber">{t("parents.financialResp")}</Badge>}
                      <Button size="sm" variant="ghost" onClick={() => unlink(c.student_id)} title={t("parents.unlink")}>
                        <Unlink className="size-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* link a child */}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div className="grow min-w-48">
                <Field label={t("parents.linkChild")}>
                  <Select value={linkStudent} onChange={(e) => setLinkStudent(e.target.value)}>
                    <option value="">{t("common.select")}</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>{s.first_name} {s.last_name} — {s.student_no}{s.class_name ? ` (${s.class_name})` : ""}</option>
                    ))}
                  </Select>
                </Field>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-navy-700 h-10 cursor-pointer">
                <input type="checkbox" checked={linkPrimary} onChange={(e) => setLinkPrimary(e.target.checked)} className="accent-teal-600 size-3.5" />
                {t("parents.primary")}
              </label>
              <label className="flex items-center gap-1.5 text-xs text-navy-700 h-10 cursor-pointer">
                <input type="checkbox" checked={linkFinancial} onChange={(e) => setLinkFinancial(e.target.checked)} className="accent-teal-600 size-3.5" />
                {t("parents.financialResp")}
              </label>
              <Button size="md" onClick={link} disabled={!linkStudent}><Plus className="size-3.5" /> {t("common.add")}</Button>
            </div>
          </div>

          {/* account */}
          <div>
            <h4 className="text-xs font-semibold text-navy-700 mb-2 flex items-center gap-1.5"><UserPlus className="size-3.5" /> {t("parents.account")}</h4>
            {detail?.account ? (
              <div className="border border-[var(--color-line)] rounded-lg px-3 py-2.5 space-y-1">
                <p className="text-xs text-navy-800 font-mono">{detail.account.username}</p>
                <Badge tone={detail.account.active ? "green" : "gray"}>{detail.account.active ? t("common.active") : t("common.inactive")}</Badge>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                <Field label={t("parents.accountUsername")}>
                  <Input dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} />
                </Field>
                <Field label={t("parents.accountPassword")}>
                  <Input dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <Button size="md" onClick={createAccount} disabled={!username.trim() || password.length < 6}>
                  <UserPlus className="size-3.5" /> {t("parents.createAccount")}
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
