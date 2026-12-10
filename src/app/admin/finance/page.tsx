"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Plus, Download, Printer, Pencil, Archive, Search, Ban, FileText, Zap, X,
  Wallet, TrendingDown, ReceiptText, Scale, Coins,
} from "lucide-react";
import {
  ResponsiveContainer, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import { useLang } from "@/components/providers/lang-provider";
import { useAction, useApp } from "@/components/providers/app-provider";
import { PageHeader, StatCard, Skeleton } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { Field, Input, Select, Textarea, FormRow } from "@/components/ui/field";
import { apiFetch, apiGet, OutboxQueuedError, ApiError } from "@/lib/offline";

// ---------------------------------------------------------------- types

interface FeeRow {
  id: number;
  name: string;
  type: string;
  amount: number;
  academic_year_id: number;
  grade_level_id: number | null;
  recurring: number;
  active: number;
  updated_at: string;
  year_name: string | null;
  level_name: string | null;
}

interface InvoiceRow {
  id: number;
  invoice_no: string;
  student_id: number;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  student_no: string;
  class_name: string | null;
  period: string | null;
  issue_date: string;
  due_date: string | null;
  status: string;
  total: number;
  paid: number;
}

interface PaymentRow {
  id: number;
  receipt_no: string;
  student_id: number;
  first_name: string;
  last_name: string;
  student_no: string;
  amount: number;
  method: string;
  payment_date: string;
  reference: string | null;
  alloc_count: number;
  alloc_total: number;
}

interface ExpenseRow {
  id: number;
  category: string;
  description: string;
  amount: number;
  expense_date: string;
  paid_to: string | null;
  reference: string | null;
  updated_at: string;
}

interface StudentOpt {
  id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  class_name: string | null;
}

interface Options {
  years: { id: number; name: string }[];
  classes: { id: number; name: string }[];
  levels: { id: number; name: string }[];
}

interface SummaryData {
  month: string;
  yearName: string | null;
  income: number;
  expenses: number;
  netResult: number;
  monthIncome: number;
  monthExpenses: number;
  invoiced: number;
  paid: number;
  outstanding: number;
  collectionRate: number;
  cashFlow: { m: string; income: number; expenses: number }[];
  expenseDistribution: { category: string; total: number }[];
  classOutstanding: { class_name: string; students: number; open_invoices: number; outstanding: number }[];
}

const PALETTE = ["#2b5680", "#14a687", "#5d8bb1", "#f59e0b", "#8f5d8bb1", "#7c3aed", "#e11d48", "#0ea5e9"];
const FEE_TYPES = ["registration", "tuition", "transport", "canteen", "supplies", "other"];
const EXP_CATEGORIES = ["salary", "rent", "electricity", "water", "supplies", "maintenance", "transport", "other"];
const PAY_METHODS = ["cash", "cheque", "transfer", "card", "other"];
const METHOD_KEY: Record<string, string> = {
  cash: "pay.cash", cheque: "pay.cheque", transfer: "pay.transfer", card: "pay.card", other: "pay.otherMethod",
};
const STATUS_TONE: Record<string, "green" | "amber" | "sky" | "gray" | "red"> = {
  paid: "green", partial: "sky", unpaid: "amber", void: "gray", draft: "gray",
};
const STATUS_KEY: Record<string, string> = {
  paid: "inv.paid", partial: "inv.partial", unpaid: "inv.unpaid", void: "inv.void", draft: "inv.draft",
};
const round2 = (n: number) => Math.round(n * 100) / 100;

function monthLabel(value: string, lang: string): string {
  const [y, m] = value.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-MA-u-nu-latn" : lang, { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
}

// ================================================================ page

export default function FinancePage() {
  const { t } = useLang();
  const [tab, setTab] = useState("overview");

  const tabs = [
    { key: "overview", label: t("fin.overview") },
    { key: "fees", label: t("fees.title") },
    { key: "invoices", label: t("inv.title") },
    { key: "payments", label: t("pay.title") },
    { key: "expenses", label: t("exp.title") },
  ];

  return (
    <div className="animate-slideup">
      <PageHeader title={t("fin.title")} subtitle={t("inv.neverDeleteNote")} />

      <div role="tablist" aria-label={t("fin.title")} className="flex flex-wrap gap-1 p-1 mb-5 rounded-xl border border-[var(--color-line)] bg-navy-50">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            role="tab"
            aria-selected={tab === tb.key}
            onClick={() => setTab(tb.key)}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              tab === tb.key ? "bg-navy-900 text-white shadow-sm" : "text-navy-600 hover:bg-white"
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === "overview" && <OverviewTab />}
      {tab === "fees" && <FeesTab />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "payments" && <PaymentsTab />}
      {tab === "expenses" && <ExpensesTab />}
    </div>
  );
}

// ================================================================ overview

function OverviewTab() {
  const { t, fmtMoney, fmtNumber, lang } = useLang();
  const [data, setData] = useState<SummaryData | null>(null);
  const [month, setMonth] = useState("");

  const monthOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      out.push({ value, label: monthLabel(value, lang) });
    }
    return out;
  }, [lang]);

  useEffect(() => {
    setData(null);
    const qs = month ? `?month=${month}` : "";
    apiGet<SummaryData>(`/api/finance/summary${qs}`).then((d) => d && setData(d));
  }, [month]);

  if (!data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <div className="grid lg:grid-cols-2 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-44" value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="">{t("common.thisMonth")}</option>
          {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
        {data.yearName && <span className="text-xs text-navy-400">{t("common.schoolYear")}: {data.yearName}</span>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <StatCard label={t("fin.totalIncome")} value={fmtMoney(data.income)} sub={`${t("common.thisMonth")}: ${fmtMoney(data.monthIncome)}`} icon={<Wallet className="size-5" />} tone="green" />
        <StatCard label={t("fin.totalExpenses")} value={fmtMoney(data.expenses)} sub={`${t("common.thisMonth")}: ${fmtMoney(data.monthExpenses)}`} icon={<TrendingDown className="size-5" />} tone="red" />
        <StatCard label={t("fin.outstanding")} value={fmtMoney(data.outstanding)} icon={<ReceiptText className="size-5" />} tone="amber" />
        <StatCard label={t("fin.netResult")} value={fmtMoney(data.netResult)} icon={<Scale className="size-5" />} tone={data.netResult >= 0 ? "teal" : "red"} />
        <StatCard label={t("fin.collectedRate")} value={`${fmtNumber(data.collectionRate, 1)}%`} sub={`${t("dash.collectedTotal")}: ${fmtMoney(data.paid)} / ${t("dash.invoicedTotal")}: ${fmtMoney(data.invoiced)}`} icon={<Coins className="size-5" />} tone="teal" />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader title={t("fin.cashFlow")} subtitle={t("fin.monthlySummary")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.cashFlow}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="m" tick={{ fontSize: 10, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} />
                <Tooltip formatter={(value) => fmtMoney(Number(value ?? 0))} />
                <Legend />
                <Bar dataKey="income" name={t("fin.income")} fill="#0d8570" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name={t("fin.expenses")} fill="#e11d48" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("exp.distribution")} />
          <div className="p-4 h-64">
            {data.expenseDistribution.length === 0 ? (
              <p className="text-xs text-navy-400 pt-16 text-center">{t("exp.noExpenses")}</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.expenseDistribution} dataKey="total" nameKey="category" outerRadius="80%" label={(e) => t(`exp.${String(e.name)}`)}>
                    {data.expenseDistribution.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                  </Pie>
                  <Tooltip formatter={(value) => fmtMoney(Number(value ?? 0))} />
                  <Legend formatter={(v) => t(`exp.${v}`)} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title={t("fin.outstandingByClass")} subtitle={t("fin.outstandingReport")} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-navy-500 text-xs">
                <th className="px-4 py-2.5 text-start font-medium">{t("dash.class")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("dash.totalStudents")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("inv.title")}</th>
                <th className="px-4 py-2.5 text-start font-medium">{t("fin.outstanding")}</th>
              </tr>
            </thead>
            <tbody>
              {data.classOutstanding.length === 0 && (
                <tr><td colSpan={4} className="py-8 text-center text-xs text-navy-400">{t("common.noData")}</td></tr>
              )}
              {data.classOutstanding.map((c) => (
                <tr key={c.class_name} className="border-b border-[var(--color-line)] last:border-0">
                  <td className="px-4 py-2.5 font-medium text-navy-800">{c.class_name}</td>
                  <td className="px-4 py-2.5 text-xs text-navy-600">{fmtNumber(c.students)}</td>
                  <td className="px-4 py-2.5 text-xs text-navy-600">{fmtNumber(c.open_invoices)}</td>
                  <td className="px-4 py-2.5 text-xs font-semibold text-amber-700">{fmtMoney(c.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ================================================================ fee structures

const EMPTY_FEE = {
  name: "", type: "tuition", amount: "", academic_year_id: "", grade_level_id: "",
  recurring: "1", active: "1",
};

function FeesTab() {
  const { t, fmtMoney } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<FeeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState<Options>({ years: [], classes: [], levels: [] });
  const [q, setQ] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<FeeRow | null>(null);
  const [form, setForm] = useState(EMPTY_FEE);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<FeeRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ q, active: activeFilter });
    const data = await apiGet<{ rows: FeeRow[] }>(`/api/fee-structures?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q, activeFilter]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiGet<Options>("/api/academics/options").then((d) => d && setOptions({ years: d.years, classes: d.classes, levels: d.levels }));
  }, []);

  const columns: Column<FeeRow>[] = useMemo(
    () => [
      { key: "name", header: t("common.name"), render: (r) => <span className="text-xs font-medium text-navy-900">{r.name}</span>, sortValue: (r) => r.name },
      { key: "type", header: t("fees.type"), render: (r) => <Badge tone="navy">{t(`fees.${r.type}`)}</Badge>, sortValue: (r) => t(`fees.${r.type}`) },
      { key: "amount", header: t("fees.amount"), render: (r) => <span className="text-xs tabular-nums font-semibold text-navy-800">{fmtMoney(r.amount)}</span>, sortValue: (r) => r.amount, className: "text-end" },
      { key: "level", header: t("fees.level"), render: (r) => <span className="text-xs text-navy-600">{r.level_name ?? t("fees.allLevels")}</span>, sortValue: (r) => r.level_name ?? "" },
      { key: "recurring", header: t("fees.recurring"), render: (r) => <Badge tone={r.recurring ? "teal" : "gray"}>{t(r.recurring ? "fees.monthly" : "fees.oneTime")}</Badge> },
      { key: "year", header: t("common.schoolYear"), render: (r) => <span className="text-xs text-navy-500">{r.year_name ?? "—"}</span> },
      { key: "active", header: t("common.status"), render: (r) => <Badge tone={r.active ? "green" : "gray"}>{t(r.active ? "common.active" : "common.inactive")}</Badge> },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
            {r.active === 1 && (
              <Button size="sm" variant="ghost" onClick={() => setArchiveTarget(r)} title={t("students.archive")}><Archive className="size-3.5 text-rose-500" /></Button>
            )}
          </div>
        ) },
    ],
    [t, fmtMoney]
  );

  function openEdit(r: FeeRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({
        name: r.name, type: r.type, amount: String(r.amount), academic_year_id: String(r.academic_year_id),
        grade_level_id: r.grade_level_id ? String(r.grade_level_id) : "", recurring: r.recurring ? "1" : "0", active: r.active ? "1" : "0",
      });
    } else {
      setForm(EMPTY_FEE);
    }
    setEditOpen(true);
  }

  async function save() {
    if (!form.name.trim() || !Number(form.amount)) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const body = {
      name: form.name.trim(),
      type: form.type,
      amount: Number(form.amount),
      academic_year_id: Number(form.academic_year_id) || undefined,
      grade_level_id: form.grade_level_id ? Number(form.grade_level_id) : null,
      recurring: form.recurring === "1",
      active: form.active === "1",
    };
    const ok = await runAction(
      () => apiFetch(editing ? `/api/fee-structures/${editing.id}` : "/api/fee-structures", {
        method: editing ? "PATCH" : "POST",
        body: editing ? { ...body, baseUpdatedAt: editing.updated_at } : body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (ok) {
      setEditOpen(false);
      void load();
    }
  }

  return (
    <Card>
      <DataTable
        rows={rows}
        columns={columns}
        loading={loading}
        emptyMessage={t("fees.noFees")}
        toolbar={
          <>
            <div className="relative grow max-w-xs">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("common.search")}
                className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
              />
            </div>
            <Select className="w-32 text-xs h-9" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value)}>
              <option value="all">{t("common.allItems")}</option>
              <option value="1">{t("common.active")}</option>
              <option value="0">{t("common.archived")}</option>
            </Select>
            <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("fees.add")}</Button>
          </>
        }
      />

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("fees.edit") : t("fees.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("common.name")} required>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("fees.type")} required>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {FEE_TYPES.map((ft) => <option key={ft} value={ft}>{t(`fees.${ft}`)}</option>)}
            </Select>
          </Field>
          <Field label={t("fees.amount")} required>
            <Input type="number" min="0" step="0.01" dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label={t("common.schoolYear")}>
            <Select value={form.academic_year_id} onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })}>
              <option value="">{t("common.select")}</option>
              {options.years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </Select>
          </Field>
          <Field label={t("fees.level")}>
            <Select value={form.grade_level_id} onChange={(e) => setForm({ ...form, grade_level_id: e.target.value })}>
              <option value="">{t("fees.allLevels")}</option>
              {options.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label={t("fees.recurring")}>
            <Select value={form.recurring} onChange={(e) => setForm({ ...form, recurring: e.target.value })}>
              <option value="1">{t("fees.monthly")}</option>
              <option value="0">{t("fees.oneTime")}</option>
            </Select>
          </Field>
          <Field label={t("common.status")}>
            <Select value={form.active} onChange={(e) => setForm({ ...form, active: e.target.value })}>
              <option value="1">{t("common.active")}</option>
              <option value="0">{t("common.inactive")}</option>
            </Select>
          </Field>
        </FormRow>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>

      <ConfirmDialog
        open={!!archiveTarget}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          await runAction(() => apiFetch(`/api/fee-structures/${archiveTarget.id}`, { method: "DELETE" }), { success: t("common.saved") });
          setArchiveTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("common.confirmDelete", { name: archiveTarget?.name ?? "" })}
        confirmLabel={t("students.archive")}
        cancelLabel={t("common.cancel")}
      />
    </Card>
  );
}

// ================================================================ invoices

function InvoicesTab() {
  const { t, fmtMoney, lang } = useLang();
  const runAction = useAction();
  const { toast } = useApp();
  const [rows, setRows] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [month, setMonth] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [page, setPage] = useState(1);

  const [genOpen, setGenOpen] = useState(false);
  const [genMonth, setGenMonth] = useState("");
  const [genConfirm, setGenConfirm] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [voidTarget, setVoidTarget] = useState<InvoiceRow | null>(null);

  const monthOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 18; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      out.push({ value, label: monthLabel(value, lang) });
    }
    return out;
  }, [lang]);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ q, status, month, class_id: classFilter, page: String(page), page_size: "20" });
    const data = await apiGet<{ rows: InvoiceRow[] }>(`/api/invoices?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q, status, month, classFilter, page]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    apiGet<Options>("/api/academics/options").then((d) => d && setClasses(d.classes ?? []));
  }, []);

  const columns: Column<InvoiceRow>[] = useMemo(
    () => [
      { key: "invoice_no", header: t("inv.invoiceNo"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.invoice_no}</span>, sortValue: (r) => r.invoice_no },
      { key: "student", header: t("inv.student"), render: (r) => (
          <div className="min-w-0">
            <p className="text-xs font-medium text-navy-900 truncate">{r.last_name}, {r.first_name}</p>
            <p className="text-[10px] text-navy-400 font-mono">{r.student_no} · {r.class_name ?? "—"}</p>
          </div>
        ), sortValue: (r) => r.last_name },
      { key: "period", header: t("inv.period"), render: (r) => <span className="text-xs tabular-nums text-navy-600">{r.period ?? "—"}</span>, sortValue: (r) => r.period ?? "" },
      { key: "total", header: t("inv.total"), render: (r) => <span className="text-xs tabular-nums">{fmtMoney(r.total)}</span>, sortValue: (r) => r.total },
      { key: "paid", header: t("inv.paidAmount"), render: (r) => <span className="text-xs tabular-nums text-teal-700">{fmtMoney(r.paid)}</span>, sortValue: (r) => r.paid },
      { key: "remaining", header: t("inv.remaining"), render: (r) => <span className={`text-xs tabular-nums font-semibold ${r.total - r.paid > 0 ? "text-amber-700" : "text-navy-400"}`}>{fmtMoney(round2(r.total - r.paid))}</span>, sortValue: (r) => r.total - r.paid },
      { key: "status", header: t("inv.status"), render: (r) => <Badge tone={STATUS_TONE[r.status] ?? "gray"}>{t(STATUS_KEY[r.status] ?? "common.status")}</Badge> },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => window.open(`/print/invoice/${r.id}`, "_blank")} title={t("inv.print")}><Printer className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" onClick={() => window.open(`/print/statement/${r.student_id}`, "_blank")} title={t("fin.printStatement")}><FileText className="size-3.5" /></Button>
            {(r.status === "unpaid" || r.status === "partial") && (
              <Button size="sm" variant="ghost" onClick={() => setVoidTarget(r)} title={t("inv.voidAction")}><Ban className="size-3.5 text-rose-500" /></Button>
            )}
          </div>
        ) },
    ],
    [t, fmtMoney]
  );

  function openGenerate() {
    const now = new Date();
    setGenMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`);
    setGenOpen(true);
  }

  async function generate() {
    setGenerating(true);
    try {
      const res = await apiFetch<{ n: number; m: number }>('/api/invoices', {
        method: "POST",
        body: { action: "generate", month: genMonth },
      });
      toast("success", t("inv.generated", { n: res.n, m: res.m }));
      setGenConfirm(false);
      setGenOpen(false);
      setPage(1);
      void load();
    } catch (err) {
      if (err instanceof OutboxQueuedError) toast("offline", t("att.savedOffline"));
      else if ((err as { code?: string }).code) {
        const e = err as ApiError;
        toast("error", e.code === "forbidden" ? t("common.notAuthorized") : e.message || e.code);
      } else toast("error", t("common.error"));
      setGenConfirm(false);
    } finally {
      setGenerating(false);
    }
  }

  return (
    <Card>
      <DataTable
        rows={rows}
        columns={columns}
        loading={loading}
        emptyMessage={t("inv.noInvoices")}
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
            <Select className="w-36 text-xs h-9" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">{t("common.allItems")}</option>
              <option value="unpaid">{t("inv.unpaid")}</option>
              <option value="partial">{t("inv.partial")}</option>
              <option value="paid">{t("inv.paid")}</option>
              <option value="void">{t("inv.void")}</option>
            </Select>
            <Select className="w-40 text-xs h-9" value={month} onChange={(e) => { setMonth(e.target.value); setPage(1); }}>
              <option value="">{t("common.allItems")}</option>
              {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
            <Select className="w-32 text-xs h-9" value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}>
              <option value="">{t("common.allItems")}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <Button size="md" variant="secondary" onClick={openGenerate}><Zap className="size-3.5" /> {t("inv.generate")}</Button>
          </>
        }
      />

      {/* generate modal */}
      <Modal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title={t("inv.generate")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setGenOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={() => setGenConfirm(true)} disabled={!genMonth}>{t("inv.generate")}</Button>
          </>
        }
      >
        <Field label={t("inv.generateFor")} required hint={t("inv.generateConfirm", { month: genMonth ? monthLabel(genMonth, lang) : "—" })}>
          <Select value={genMonth} onChange={(e) => setGenMonth(e.target.value)}>
            {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </Field>
      </Modal>

      <ConfirmDialog
        open={genConfirm}
        onClose={() => setGenConfirm(false)}
        onConfirm={generate}
        loading={generating}
        danger={false}
        title={t("common.confirmTitle")}
        message={t("inv.generateConfirm", { month: genMonth ? monthLabel(genMonth, lang) : "—" })}
        confirmLabel={t("inv.generate")}
        cancelLabel={t("common.cancel")}
      />

      <ConfirmDialog
        open={!!voidTarget}
        onClose={() => setVoidTarget(null)}
        onConfirm={async () => {
          if (!voidTarget) return;
          await runAction(() => apiFetch(`/api/invoices/${voidTarget.id}`, { method: "PATCH", body: { action: "void" } }), { success: t("common.saved") });
          setVoidTarget(null);
          void load();
        }}
        title={t("common.confirmTitle")}
        message={t("inv.voidConfirm")}
        confirmLabel={t("inv.voidAction")}
        cancelLabel={t("common.cancel")}
      />
    </Card>
  );
}

// ================================================================ payments

const EMPTY_PAYMENT = {
  student_id: "", amount: "", method: "cash", payment_date: "", reference: "", notes: "",
};

function PaymentsTab() {
  const { t, fmtMoney, fmtDate, fmtNumber } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [methodFilter, setMethodFilter] = useState("");
  const [month, setMonth] = useState("");
  const [page, setPage] = useState(1);

  const [recordOpen, setRecordOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_PAYMENT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [studentQuery, setStudentQuery] = useState("");
  const [studentResults, setStudentResults] = useState<StudentOpt[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<StudentOpt | null>(null);
  const [openInvoices, setOpenInvoices] = useState<InvoiceRow[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ q, method: methodFilter, month, page: String(page), page_size: "20" });
    const data = await apiGet<{ rows: PaymentRow[] }>(`/api/payments?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q, methodFilter, month, page]);

  useEffect(() => { void load(); }, [load]);

  // student search (debounced) — results cleared from the change handler, not in the effect
  useEffect(() => {
    if (!studentQuery.trim()) return;
    const id = setTimeout(() => {
      apiGet<{ rows: StudentOpt[] }>(`/api/students?q=${encodeURIComponent(studentQuery)}&page_size=10`).then((d) => setStudentResults(d?.rows ?? []));
    }, 250);
    return () => clearTimeout(id);
  }, [studentQuery]);

  // open invoices of the selected student → allocation preview
  useEffect(() => {
    if (!selectedStudent) return;
    apiGet<{ rows: InvoiceRow[] }>(`/api/invoices?student_id=${selectedStudent.id}&status=open&page_size=100`).then((d) => {
      const list = [...(d?.rows ?? [])].sort((a, b) => String(a.period ?? "").localeCompare(String(b.period ?? "")) || a.id - b.id);
      setOpenInvoices(list);
    });
  }, [selectedStudent]);

  const outstanding = useMemo(
    () => round2(openInvoices.reduce((acc, i) => acc + round2(i.total - i.paid), 0)),
    [openInvoices]
  );
  const amount = Number(form.amount) || 0;
  const exceeds = amount > 0 && amount > outstanding + 0.01;
  const preview = useMemo(() => {
    const out: { inv: InvoiceRow; remaining: number; alloc: number }[] = [];
    let left = round2(amount);
    for (const inv of openInvoices) {
      const remaining = round2(inv.total - inv.paid);
      const alloc = round2(Math.min(remaining, left));
      out.push({ inv, remaining, alloc });
      if (left >= 0.01 && alloc >= 0.01) left = round2(left - alloc);
    }
    return out;
  }, [openInvoices, amount]);

  const columns: Column<PaymentRow>[] = useMemo(
    () => [
      { key: "receipt_no", header: t("pay.receiptNo"), render: (r) => <span className="font-mono text-xs text-navy-500">{r.receipt_no}</span>, sortValue: (r) => r.receipt_no },
      { key: "student", header: t("inv.student"), render: (r) => (
          <div className="min-w-0">
            <p className="text-xs font-medium text-navy-900 truncate">{r.last_name}, {r.first_name}</p>
            <p className="text-[10px] text-navy-400 font-mono">{r.student_no}</p>
          </div>
        ), sortValue: (r) => r.last_name },
      { key: "amount", header: t("common.amount"), render: (r) => <span className="text-xs tabular-nums font-semibold text-teal-700">{fmtMoney(r.amount)}</span>, sortValue: (r) => r.amount },
      { key: "method", header: t("pay.method"), render: (r) => <Badge tone="navy">{t(METHOD_KEY[r.method] ?? "pay.otherMethod")}</Badge> },
      { key: "date", header: t("pay.paymentDate"), render: (r) => <span className="text-xs text-navy-600">{fmtDate(r.payment_date)}</span>, sortValue: (r) => r.payment_date },
      { key: "reference", header: t("pay.reference"), render: (r) => <span className="text-[10px] font-mono text-navy-400">{r.reference ?? "—"}</span> },
      { key: "alloc", header: t("pay.allocations"), render: (r) => (
          <span className="text-xs text-navy-600">
            {r.alloc_count > 0 ? `${fmtNumber(r.alloc_count)} · ${fmtMoney(r.alloc_total)}` : t("pay.unallocated")}
          </span>
        ), sortValue: (r) => r.alloc_count },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <Button size="sm" variant="ghost" onClick={() => window.open(`/print/receipt/${r.id}`, "_blank")} title={t("pay.print")}>
            <Printer className="size-3.5" />
          </Button>
        ) },
    ],
    [t, fmtMoney, fmtDate, fmtNumber]
  );

  function openRecord() {
    const today = new Date().toISOString().slice(0, 10);
    setForm({ ...EMPTY_PAYMENT, payment_date: today });
    setFormError("");
    setStudentQuery("");
    setStudentResults([]);
    setSelectedStudent(null);
    setOpenInvoices([]);
    setRecordOpen(true);
  }

  async function save() {
    if (!selectedStudent || !Number(form.amount) || !form.payment_date) {
      setFormError(t("common.validation"));
      return;
    }
    if (amount > outstanding + 0.01) {
      setFormError(t("pay.exceedsOutstanding"));
      return;
    }
    setSaving(true);
    const ok = await runAction(
      () =>
        apiFetch("/api/payments", {
          method: "POST",
          body: {
            student_id: selectedStudent.id,
            amount: Number(form.amount),
            method: form.method,
            payment_date: form.payment_date,
            reference: form.reference || undefined,
            notes: form.notes || undefined,
          },
        }),
      { success: t("pay.allocationDone") }
    );
    setSaving(false);
    if (ok) {
      setRecordOpen(false);
      setPage(1);
      void load();
    }
  }

  return (
    <Card>
      <DataTable
        rows={rows}
        columns={columns}
        loading={loading}
        emptyMessage={t("pay.noPayments")}
        toolbar={
          <>
            <div className="relative grow max-w-xs">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder={t("common.search")}
                className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
              />
            </div>
            <Select className="w-36 text-xs h-9" value={methodFilter} onChange={(e) => { setMethodFilter(e.target.value); setPage(1); }}>
              <option value="">{t("common.allItems")}</option>
              {PAY_METHODS.map((m) => <option key={m} value={m}>{t(METHOD_KEY[m])}</option>)}
            </Select>
            <Input
              type="month"
              className="w-36 h-9 text-xs"
              dir="ltr"
              value={month}
              onChange={(e) => { setMonth(e.target.value); setPage(1); }}
              aria-label={t("inv.period")}
            />
            <Button
              size="md"
              variant="outline"
              onClick={() => window.open(`/api/payments?format=csv&q=${encodeURIComponent(q)}&method=${methodFilter}&month=${month}`, "_blank")}
            >
              <Download className="size-3.5" /> {t("common.export")}
            </Button>
            <Button size="md" variant="secondary" onClick={openRecord}><Plus className="size-3.5" /> {t("pay.record")}</Button>
          </>
        }
      />

      <Modal
        open={recordOpen}
        onClose={() => setRecordOpen(false)}
        title={t("pay.record")}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => setRecordOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving} disabled={!!formError || exceeds}>{t("common.save")}</Button>
          </>
        }
      >
        {/* student picker */}
        <Field label={t("inv.student")} required>
          {selectedStudent ? (
            <div className="flex items-center justify-between gap-2 p-2 rounded-lg border border-teal-300 bg-teal-50">
              <div className="text-xs">
                <span className="font-medium text-navy-900">{selectedStudent.last_name}, {selectedStudent.first_name}</span>
                <span className="ms-2 font-mono text-navy-400">{selectedStudent.student_no}{selectedStudent.class_name ? ` · ${selectedStudent.class_name}` : ""}</span>
              </div>
              <Button size="sm" variant="ghost" onClick={() => { setSelectedStudent(null); setOpenInvoices([]); }} title={t("common.clear")}><X className="size-3.5" /></Button>
            </div>
          ) : (
            <div>
              <div className="relative">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
                <input
                  autoFocus
                  value={studentQuery}
                  onChange={(e) => {
                    setStudentQuery(e.target.value);
                    if (!e.target.value.trim()) setStudentResults([]);
                  }}
                  placeholder={t("students.searchPlaceholder")}
                  className="w-full h-10 rounded-lg border border-navy-200 ps-9 pe-3 text-sm outline-none focus:border-teal-400"
                />
              </div>
              {studentResults.length > 0 && (
                <div className="mt-1.5 max-h-40 overflow-y-auto rounded-lg border border-navy-200 divide-y divide-[var(--color-line)]">
                  {studentResults.map((s) => (
                    <button
                      key={s.id}
                      className="w-full text-start px-3 py-2 text-xs hover:bg-navy-50"
                      onClick={() => { setSelectedStudent(s); setStudentResults([]); setStudentQuery(""); }}
                    >
                      <span className="font-medium text-navy-900">{s.last_name}, {s.first_name}</span>
                      <span className="ms-2 font-mono text-navy-400">{s.student_no}{s.class_name ? ` · ${s.class_name}` : ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </Field>

        <FormRow>
          <Field label={t("common.amount")} required>
            <Input type="number" min="0" step="0.01" dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label={t("pay.method")} required>
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {PAY_METHODS.map((m) => <option key={m} value={m}>{t(METHOD_KEY[m])}</option>)}
            </Select>
          </Field>
          <Field label={t("pay.paymentDate")} required>
            <Input type="date" dir="ltr" value={form.payment_date} onChange={(e) => setForm({ ...form, payment_date: e.target.value })} />
          </Field>
          <Field label={t("pay.reference")}>
            <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Field>
          <Field label={t("common.notes")} className="sm:col-span-2">
            <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </FormRow>

        {/* allocation preview */}
        {selectedStudent && (
          <div className="mt-4 rounded-lg border border-[var(--color-line)] overflow-hidden">
            <div className="px-3 py-2 bg-navy-50 border-b border-[var(--color-line)] flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-navy-800">{t("pay.openInvoices")}</span>
              <span className="text-[10px] text-navy-400">{t("pay.autoAllocate")}</span>
            </div>
            {openInvoices.length === 0 ? (
              <p className="px-3 py-4 text-xs text-navy-400">{t("pay.noOpenInvoices")}</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-navy-400 text-[10px] uppercase">
                    <th className="px-3 py-1.5 text-start font-medium">{t("inv.invoiceNo")}</th>
                    <th className="px-3 py-1.5 text-start font-medium">{t("inv.period")}</th>
                    <th className="px-3 py-1.5 text-start font-medium">{t("inv.remaining")}</th>
                    <th className="px-3 py-1.5 text-start font-medium">{t("pay.suggestedFor")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.map(({ inv, remaining, alloc }) => (
                    <tr key={inv.id} className="border-t border-[var(--color-line)]">
                      <td className="px-3 py-1.5 font-mono text-navy-500">{inv.invoice_no}</td>
                      <td className="px-3 py-1.5 tabular-nums text-navy-600">{inv.period ?? "—"}</td>
                      <td className="px-3 py-1.5 tabular-nums text-amber-700">{fmtMoney(remaining)}</td>
                      <td className="px-3 py-1.5 tabular-nums font-semibold text-teal-700">{alloc >= 0.01 ? fmtMoney(alloc) : "—"}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-[var(--color-line)] bg-navy-50/60">
                    <td colSpan={2} className="px-3 py-2 font-medium text-navy-700">{t("fin.outstanding")}</td>
                    <td className="px-3 py-2 tabular-nums font-semibold text-amber-700">{fmtMoney(outstanding)}</td>
                    <td className="px-3 py-2 tabular-nums font-semibold text-teal-700">{fmtMoney(round2(Math.min(amount, outstanding)))}</td>
                  </tr>
                </tbody>
              </table>
            )}
            {exceeds && (
              <p className="px-3 py-2 bg-rose-50 text-rose-600 border-t border-[var(--color-line)]">{t("pay.exceedsOutstanding")}</p>
            )}
          </div>
        )}
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>
    </Card>
  );
}

// ================================================================ expenses

const EMPTY_EXPENSE = {
  category: "other", description: "", amount: "", expense_date: "", paid_to: "", reference: "",
};

function ExpensesTab() {
  const { t, fmtMoney, fmtDate } = useLang();
  const runAction = useAction();
  const [rows, setRows] = useState<ExpenseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [form, setForm] = useState(EMPTY_EXPENSE);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ q, category, from, to, page: String(page), page_size: "20" });
    const data = await apiGet<{ rows: ExpenseRow[] }>(`/api/expenses?${qs}`);
    setRows(data?.rows ?? []);
    setLoading(false);
  }, [q, category, from, to, page]);

  useEffect(() => { void load(); }, [load]);

  const columns: Column<ExpenseRow>[] = useMemo(
    () => [
      { key: "date", header: t("exp.date"), render: (r) => <span className="text-xs text-navy-600">{fmtDate(r.expense_date)}</span>, sortValue: (r) => r.expense_date },
      { key: "category", header: t("exp.category"), render: (r) => <Badge tone="navy">{t(`exp.${r.category}`)}</Badge>, sortValue: (r) => r.category },
      { key: "description", header: t("exp.description"), render: (r) => <span className="text-xs text-navy-800">{r.description}</span>, sortValue: (r) => r.description },
      { key: "amount", header: t("common.amount"), render: (r) => <span className="text-xs tabular-nums font-semibold text-rose-700">{fmtMoney(r.amount)}</span>, sortValue: (r) => r.amount },
      { key: "paid_to", header: t("exp.paidTo"), render: (r) => <span className="text-xs text-navy-600">{r.paid_to ?? "—"}</span>, sortValue: (r) => r.paid_to ?? "" },
      { key: "reference", header: t("exp.reference"), render: (r) => <span className="text-[10px] font-mono text-navy-400">{r.reference ?? "—"}</span> },
      { key: "actions", header: t("common.actions"), render: (r) => (
          <Button size="sm" variant="ghost" onClick={() => openEdit(r)} title={t("common.edit")}><Pencil className="size-3.5" /></Button>
        ) },
    ],
    [t, fmtMoney, fmtDate]
  );

  function openEdit(r: ExpenseRow | null) {
    setEditing(r);
    setFormError("");
    if (r) {
      setForm({
        category: r.category, description: r.description, amount: String(r.amount),
        expense_date: r.expense_date, paid_to: r.paid_to ?? "", reference: r.reference ?? "",
      });
    } else {
      setForm({ ...EMPTY_EXPENSE, expense_date: new Date().toISOString().slice(0, 10) });
    }
    setEditOpen(true);
  }

  async function save() {
    if (!form.description.trim() || !Number(form.amount) || !form.expense_date) {
      setFormError(t("common.validation"));
      return;
    }
    setSaving(true);
    const body = {
      category: form.category,
      description: form.description.trim(),
      amount: Number(form.amount),
      expense_date: form.expense_date,
      paid_to: form.paid_to || undefined,
      reference: form.reference || undefined,
    };
    const ok = await runAction(
      () => apiFetch(editing ? `/api/expenses/${editing.id}` : "/api/expenses", {
        method: editing ? "PATCH" : "POST",
        body: editing ? { ...body, baseUpdatedAt: editing.updated_at } : body,
      }),
      { success: t("common.saved") }
    );
    setSaving(false);
    if (ok) {
      setEditOpen(false);
      void load();
    }
  }

  return (
    <Card>
      <DataTable
        rows={rows}
        columns={columns}
        loading={loading}
        emptyMessage={t("exp.noExpenses")}
        toolbar={
          <>
            <div className="relative grow max-w-xs">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder={t("common.search")}
                className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
              />
            </div>
            <Select className="w-36 text-xs h-9" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}>
              <option value="">{t("common.allItems")}</option>
              {EXP_CATEGORIES.map((c) => <option key={c} value={c}>{t(`exp.${c}`)}</option>)}
            </Select>
            <Input
              type="month"
              className="w-32 h-9 text-xs"
              dir="ltr"
              value={from}
              onChange={(e) => { setFrom(e.target.value); setPage(1); }}
              aria-label={t("common.from")}
            />
            <Input
              type="month"
              className="w-32 h-9 text-xs"
              dir="ltr"
              value={to}
              onChange={(e) => { setTo(e.target.value); setPage(1); }}
              aria-label={t("common.to")}
            />
            <Button
              size="md"
              variant="outline"
              onClick={() => window.open(`/api/expenses?format=csv&q=${encodeURIComponent(q)}&category=${category}&from=${from}&to=${to}`, "_blank")}
            >
              <Download className="size-3.5" /> {t("common.export")}
            </Button>
            <Button size="md" onClick={() => openEdit(null)}><Plus className="size-3.5" /> {t("exp.add")}</Button>
          </>
        }
      />

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title={editing ? t("exp.edit") : t("exp.add")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={save} loading={saving}>{t("common.save")}</Button>
          </>
        }
      >
        <FormRow>
          <Field label={t("exp.category")} required>
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {EXP_CATEGORIES.map((c) => <option key={c} value={c}>{t(`exp.${c}`)}</option>)}
            </Select>
          </Field>
          <Field label={t("exp.date")} required>
            <Input type="date" dir="ltr" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} />
          </Field>
          <Field label={t("common.amount")} required>
            <Input type="number" min="0" step="0.01" dir="ltr" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </Field>
          <Field label={t("exp.paidTo")}>
            <Input value={form.paid_to} onChange={(e) => setForm({ ...form, paid_to: e.target.value })} />
          </Field>
          <Field label={t("exp.reference")}>
            <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </Field>
        </FormRow>
        <Field label={t("exp.description")} required className="mt-4">
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        {formError && <p className="mt-3 text-xs text-rose-600">{formError}</p>}
      </Modal>
    </Card>
  );
}
