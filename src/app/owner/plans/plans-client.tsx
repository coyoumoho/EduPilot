"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Save } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch, apiGet } from "@/lib/offline";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Field, Input, FormRow } from "@/components/ui/field";

/**
 * Subscription plans management (Phase 6): the Platform Owner edits every
 * limit of every plan here — no code changes are ever needed.
 */
interface PlanRow {
  id: number; code: string; name: string;
  max_admins: number; max_teachers: number; max_parents: number; max_students: number;
  max_devices: number | null; is_custom: number; active: number; price_note: string | null;
  setup_fee: number; annual_fee: number;
}

const EMPTY = { code: "", name: "", max_admins: "2", max_teachers: "10", max_parents: "250", max_students: "200", max_devices: "", price_note: "", setup_fee: "500", annual_fee: "600" };

export default function OwnerPlansClient() {
  const { t } = useLang();
  const { toast } = useApp();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, PlanRow>>({});

  const load = useCallback(async () => {
    setLoading(true);
    const data = await apiGet<{ rows: PlanRow[] }>("/api/plans");
    setPlans(data?.rows ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createPlan() {
    if (!form.code.trim() || !form.name.trim()) { setError(t("common.validation")); return; }
    setSaving(true);
    try {
      await apiFetch("/api/plans", {
        method: "POST",
        body: {
          code: form.code, name: form.name,
          max_admins: Number(form.max_admins), max_teachers: Number(form.max_teachers),
          max_parents: Number(form.max_parents), max_students: Number(form.max_students),
          max_devices: form.max_devices ? Number(form.max_devices) : null,
          price_note: form.price_note || undefined,
          setup_fee: Number(form.setup_fee) || 500,
          annual_fee: Number(form.annual_fee) || 600,
        },
      });
      toast("success", t("common.saved"));
      setCreateOpen(false);
      setForm(EMPTY);
      void load();
    } catch { setError(t("common.error")); } finally { setSaving(false); }
  }

  async function savePlan(p: PlanRow) {
    try {
      await apiFetch(`/api/plans/${p.id}`, {
        method: "PATCH",
        body: {
          name: p.name, max_admins: p.max_admins, max_teachers: p.max_teachers,
          max_parents: p.max_parents, max_students: p.max_students, max_devices: p.max_devices,
          setup_fee: p.setup_fee, annual_fee: p.annual_fee,
        },
      });
      toast("success", t("common.saved"));
      setDrafts((d) => { const { [p.id]: _drop, ...rest } = d; return rest; });
      void load();
    } catch { toast("error", t("common.error")); }
  }

  const current = (p: PlanRow) => drafts[p.id] ?? p;

  return (
    <div>
      <PageHeader
        title={t("plans.title")}
        subtitle={t("plans.subtitle")}
        actions={
          <Button size="md" onClick={() => { setForm(EMPTY); setError(""); setCreateOpen(true); }}>
            <Plus className="size-3.5" /> {t("plans.add")}
          </Button>
        }
      />

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {loading ? (
          <p className="text-sm text-navy-500">{t("common.loading")}</p>
        ) : (
          plans.map((p) => {
            const d = current(p);
            return (
              <Card key={p.id}>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-navy-500">{d.code}</span>
                    {p.is_custom ? <Badge tone="violet">{t("plans.custom")}</Badge> : null}
                    {!p.active ? <Badge tone="gray">{t("common.inactive")}</Badge> : null}
                  </div>
                </div>
                <Field label={t("common.name")}>
                  <Input value={d.name} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, name: e.target.value } })} />
                </Field>
                <FormRow>
                  <Field label={t("license.kind_admins")}><Input dir="ltr" type="number" value={d.max_admins} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, max_admins: Number(e.target.value) } })} /></Field>
                  <Field label={t("license.kind_teachers")}><Input dir="ltr" type="number" value={d.max_teachers} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, max_teachers: Number(e.target.value) } })} /></Field>
                  <Field label={t("license.kind_parents")}><Input dir="ltr" type="number" value={d.max_parents} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, max_parents: Number(e.target.value) } })} /></Field>
                  <Field label={t("license.kind_students")}><Input dir="ltr" type="number" value={d.max_students} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, max_students: Number(e.target.value) } })} /></Field>
                </FormRow>
                {/* upgrade 0005 — the subscription pricing of this plan */}
                <FormRow>
                  <Field label={t("plans.setupFee")} hint="MAD once"><Input dir="ltr" type="number" value={d.setup_fee} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, setup_fee: Number(e.target.value) } })} /></Field>
                  <Field label={t("plans.annualFee")} hint="MAD / year"><Input dir="ltr" type="number" value={d.annual_fee} onChange={(e) => setDrafts({ ...drafts, [p.id]: { ...d, annual_fee: Number(e.target.value) } })} /></Field>
                </FormRow>
                <p className="text-[11px] text-navy-400 mt-1" dir="ltr">{d.setup_fee} {t("subscription.madOnce")} + {d.annual_fee} {t("subscription.madYear")}</p>
                <div className="flex items-center gap-2 mt-3">
                  <Button size="sm" onClick={() => savePlan(d)}><Save className="size-3.5" /> {t("common.save")}</Button>
                  {p.is_custom && p.active ? (
                    <Button size="sm" variant="ghost" onClick={async () => {
                      await apiFetch(`/api/plans/${p.id}`, { method: "PATCH", body: { active: false } });
                      toast("success", t("common.updated"));
                      void load();
                    }}>{t("common.inactive")}</Button>
                  ) : null}
                </div>
              </Card>
            );
          })
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t("plans.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={createPlan} loading={saving}>{t("common.create")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("plans.code")} required><Input dir="ltr" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></Field>
          <Field label={t("common.name")} required><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label={t("license.kind_admins")}><Input dir="ltr" type="number" value={form.max_admins} onChange={(e) => setForm({ ...form, max_admins: e.target.value })} /></Field>
          <Field label={t("license.kind_teachers")}><Input dir="ltr" type="number" value={form.max_teachers} onChange={(e) => setForm({ ...form, max_teachers: e.target.value })} /></Field>
          <Field label={t("license.kind_parents")}><Input dir="ltr" type="number" value={form.max_parents} onChange={(e) => setForm({ ...form, max_parents: e.target.value })} /></Field>
          <Field label={t("license.kind_students")}><Input dir="ltr" type="number" value={form.max_students} onChange={(e) => setForm({ ...form, max_students: e.target.value })} /></Field>
          <Field label={t("plans.setupFee")} hint="MAD once"><Input dir="ltr" type="number" value={form.setup_fee} onChange={(e) => setForm({ ...form, setup_fee: e.target.value })} /></Field>
          <Field label={t("plans.annualFee")} hint="MAD / year"><Input dir="ltr" type="number" value={form.annual_fee} onChange={(e) => setForm({ ...form, annual_fee: e.target.value })} /></Field>
        </FormRow>
        {error && <p className="mt-3 text-xs text-rose-600">{error}</p>}
      </Modal>
    </div>
  );
}
