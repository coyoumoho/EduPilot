"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Wallet, TrendingUp, Scale, AlertTriangle, BellRing, Download, Printer, RefreshCw, Coins, CheckCircle2, X,
} from "lucide-react";
import {
  ResponsiveContainer, BarChart, Bar, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/field";
import { DataTable, type Column } from "@/components/ui/data-table";
import { PageHeader, StatCard, Skeleton, EmptyState } from "@/components/ui/stat";
import { apiGet, apiFetch } from "@/lib/offline";

/**
 * Financial intelligence — ACTUAL data (aging, monthly series, behavior,
 * top outstanding) and a clearly-labeled ESTIMATED forecast with its
 * assumptions and confidence. Alerts refresh on load; payment reminders can
 * be sent to parents with outstanding balances.
 */

interface Analysis {
  yearId: number;
  yearName: string;
  from: string;
  to: string;
  totals: { invoiced: number; paid: number; outstanding: number; overdue: number; expenses: number; netResult: number; collectionRate: number };
  aging: { key: string; total: number; count: number }[];
  monthly: { m: string; income: number; expenses: number; invoiced: number; net: number }[];
  topOutstanding: {
    student_id: number;
    student_no: string;
    first_name: string;
    last_name: string;
    class_name: string | null;
    invoiced: number;
    paid: number;
    outstanding: number;
    last_payment_date: string | null;
  }[];
  behavior: { onTimeRate: number; avgDaysLate: number; paymentsAnalyzed: number; perMonth: { m: string; onTime: number; late: number; onTimeRate: number }[] };
  expenseByCategory: { category: string; total: number }[];
  forecast: { m: string; baseline: number; expectedCollection: number; total: number; estimated: true }[];
  forecastMeta: { method: string; assumptions: string[]; historyMonths: number; historyCoverage: number; confidence: "low" | "medium" | "high"; confidenceReason: string };
}

interface Alert {
  id: number;
  kind: string;
  severity: "info" | "warning" | "critical";
  student_id: number | null;
  title: string;
  message: string;
  amount: number | null;
  period: string | null;
}

export default function FinanceIntelligencePage() {
  const { t, fmtMoney, fmtNumber, fmtDate } = useLang();
  const action = useAction();

  const [years, setYears] = useState<{ id: number; name: string }[]>([]);
  const [yearId, setYearId] = useState("");
  const [classId, setClassId] = useState("");
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiGet<{ years: { id: number; name: string }[]; classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => {
      if (d) {
        setYears(d.years ?? []);
        setClasses(d.classes ?? []);
      }
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (yearId) qs.set("year_id", yearId);
    if (classId) qs.set("class_id", classId);
    const d = await apiGet<{ analysis: Analysis; alerts: Alert[] }>(`/api/finance/analysis?${qs.toString()}`);
    setAnalysis(d?.analysis ?? null);
    setAlerts(d?.alerts ?? null);
    setLoading(false);
  }, [yearId, classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const dismiss = useCallback(
    async (id: number) => {
      await action(
        async () => {
          await apiFetch("/api/finance/analysis", { method: "POST", body: { action: "dismiss", alert_id: id } });
        },
        {}
      );
      // local removal even if dismiss endpoint keeps it simple
      setAlerts((a) => (a ? a.filter((x) => x.id !== id) : a));
    },
    [action]
  );

  const remind = useCallback(async () => {
    await action(
      async () => {
        const d = await apiFetch<{ reminders: number }>("/api/finance/analysis", { method: "POST", body: { action: "remind" } });
        if (d?.reminders !== undefined) window.alert(t("fi.remindSent", { n: d.reminders }));
      },
      {}
    );
  }, [action, t]);

  // combined actual + forecast chart data (actual solid, forecast dashed)
  const chartData = [
    ...(analysis?.monthly ?? []).map((m) => ({ m: m.m.slice(5), income: m.income, estimatedIncome: null as number | null })),
    ...(analysis?.forecast ?? []).map((f) => ({ m: f.m.slice(5), income: null as number | null, estimatedIncome: f.total })),
  ];

  const agingData = analysis?.aging.map((b) => ({ key: t(b.key === "current" ? "fi.current" : `aging.${b.key}`), total: b.total })) ?? [];

  const outstandingColumns: Column<(Analysis["topOutstanding"][number] & { id: number })>[] = [
    {
      key: "student",
      header: t("msg.student"),
      render: (r) => (
        <div className="min-w-0">
          <p className="text-sm font-medium text-navy-900 truncate">
            {r.first_name} {r.last_name}
          </p>
          <p className="text-[10px] text-navy-400 font-mono">{r.student_no}</p>
        </div>
      ),
    },
    { key: "class", header: t("msg.class"), render: (r) => <span className="text-xs text-navy-500">{r.class_name ?? "—"}</span> },
    { key: "invoiced", header: t("fi.invoiced"), render: (r) => <span className="text-xs tabular-nums">{fmtMoney(r.invoiced)}</span> },
    { key: "paid", header: t("fi.paid"), render: (r) => <span className="text-xs tabular-nums text-emerald-600">{fmtMoney(r.paid)}</span> },
    { key: "outstanding", header: t("fi.outstanding"), render: (r) => <span className="text-xs font-semibold tabular-nums text-rose-600">{fmtMoney(r.outstanding)}</span> },
    {
      key: "last",
      header: t("fi.lastPayment"),
      render: (r) => <span className="text-xs text-navy-400">{r.last_payment_date ? fmtDate(r.last_payment_date) : "—"}</span>,
    },
  ];
  const topRows = (analysis?.topOutstanding ?? []).map((r) => ({ ...r, id: r.student_id }));

  const confTone = analysis?.forecastMeta.confidence === "high" ? "green" : analysis?.forecastMeta.confidence === "medium" ? "amber" : "red";

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("fi.title")}
        subtitle={t("fi.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Select className="h-8 w-36 text-xs" value={yearId} onChange={(e) => setYearId(e.target.value)}>
              <option value="">{t("common.all")}</option>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </Select>
            <Select className="h-8 w-36 text-xs" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">{t("common.all")}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Button size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw className="size-3.5" />
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => window.open(`/api/finance/analysis?format=csv${yearId ? `&year_id=${yearId}` : ""}${classId ? `&class_id=${classId}` : ""}`, "_blank")}
            >
              <Download className="size-3.5" /> {t("fi.exportCsv")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="size-3.5" /> {t("fi.printReport")}
            </Button>
            <Button size="sm" onClick={() => void remind()}>
              <BellRing className="size-3.5" /> {t("fi.remind")}
            </Button>
          </div>
        }
      />

      {loading && !analysis && <Skeleton className="h-40 mb-4" />}

      {analysis && (
        <>
          {/* ---- actual totals ---- */}
          <p className="text-[11px] font-semibold text-navy-500 uppercase tracking-wide mb-2">{t("fi.actualSection")}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
            <StatCard label={t("fi.paid")} value={fmtMoney(analysis.totals.paid)} tone="teal" icon={<Wallet className="size-5" />} />
            <StatCard label={t("fi.outstanding")} value={fmtMoney(analysis.totals.outstanding)} tone="amber" icon={<Scale className="size-5" />} sub={`${t("fi.overdue")}: ${fmtMoney(analysis.totals.overdue)}`} />
            <StatCard label={t("fi.invoiced")} value={fmtMoney(analysis.totals.invoiced)} tone="navy" icon={<Coins className="size-5" />} sub={`${t("fi.collectionRate")}: ${fmtNumber(analysis.totals.collectionRate, 1)}%`} />
            <StatCard label={t("fi.netResult")} value={fmtMoney(analysis.totals.netResult)} tone={analysis.totals.netResult >= 0 ? "green" : "red"} icon={<TrendingUp className="size-5" />} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* ---- aging ---- */}
            <Card>
              <CardHeader title={t("fi.aging")} subtitle={`${t("fi.overdue")}: ${fmtMoney(analysis.totals.overdue)}`} />
              <div className="px-2 pb-3">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={agingData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                    <XAxis dataKey="key" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="total" fill="#2b5680" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* ---- behavior ---- */}
            <Card>
              <CardHeader
                title={t("fi.behavior")}
                subtitle={t("fi.paymentsAnalyzed", { n: analysis.behavior.paymentsAnalyzed })}
              />
              <div className="px-4 pb-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl bg-navy-50 p-3">
                    <p className="text-[10px] text-navy-400">{t("fi.onTimeRate")}</p>
                    <p className="text-xl font-semibold text-emerald-600 tabular-nums">{fmtNumber(analysis.behavior.onTimeRate, 1)}%</p>
                  </div>
                  <div className="rounded-xl bg-navy-50 p-3">
                    <p className="text-[10px] text-navy-400">{t("fi.avgDaysLate")}</p>
                    <p className="text-xl font-semibold text-amber-600 tabular-nums">{fmtNumber(analysis.behavior.avgDaysLate, 1)}</p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {analysis.behavior.perMonth.slice(-6).map((m) => (
                    <div key={m.m} className="flex items-center gap-2 text-xs">
                      <span className="font-mono text-[10px] text-navy-400 w-12">{m.m}</span>
                      <div className="h-2 rounded-full bg-navy-100 overflow-hidden grow">
                        <div className="h-full bg-emerald-500" style={{ width: `${m.onTimeRate}%` }} />
                      </div>
                      <span className="text-[10px] text-navy-500 tabular-nums w-10 text-end">{fmtNumber(m.onTimeRate, 0)}%</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          {/* ---- monthly actual + estimated forecast ---- */}
          <Card className="mt-4">
            <CardHeader
              title={t("fi.forecast")}
              subtitle={`${t("fi.historyMonths", { n: analysis.forecastMeta.historyMonths })} · ${t("fi.coverage", { p: fmtNumber(analysis.forecastMeta.historyCoverage * 100, 0) })}`}
              actions={<Badge tone={confTone}>{t("fi.confidence")}: {t(`fi.conf.${analysis.forecastMeta.confidence}`)}</Badge>}
            />
            <div className="px-2 pb-3">
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                  <XAxis dataKey="m" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area type="monotone" dataKey="income" name={t("fi.paid")} stroke="#14a687" fill="#14a687" fillOpacity={0.25} strokeWidth={2} connectNulls={false} />
                  <Line type="monotone" dataKey="estimatedIncome" name={`${t("fi.estimated")} — ${t("fi.forecast")}`} stroke="#f59e0b" strokeDasharray="6 4" strokeWidth={2} dot={{ r: 3 }} connectNulls={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="px-4 pb-4 space-y-2 border-t border-dashed border-[var(--color-line)] pt-3">
              <div className="flex items-start gap-2 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3.5 py-2.5">
                <AlertTriangle className="size-3.5 text-amber-600 mt-0.5 shrink-0" />
                <p className="text-[11px] text-amber-800">{t("fi.disclaimer")}</p>
              </div>
              <p className="text-[11px] font-semibold text-navy-600">{t("fi.assumptions")}:</p>
              {analysis.forecastMeta.assumptions.map((a, i) => (
                <p key={i} className="text-[11px] text-navy-500 flex items-start gap-1.5">
                  <span className="text-navy-300">•</span> {a}
                </p>
              ))}
              <p className="text-[10px] text-navy-400">{analysis.forecastMeta.confidenceReason}</p>
            </div>
          </Card>

          {/* ---- top outstanding ---- */}
          <Card className="mt-4">
            <CardHeader title={t("fi.topOutstanding")} />
            {topRows.length ? (
              <DataTable columns={outstandingColumns} rows={topRows} pageSize={8} />
            ) : (
              <EmptyState title={t("common.noData")} />
            )}
          </Card>

          {/* ---- alerts ---- */}
          <Card className="mt-4">
            <CardHeader title={t("fi.alerts")} subtitle={alerts ? `${alerts.length}` : undefined} />
            <div className="px-4 pb-4">
              {!alerts || alerts.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 rounded-xl px-4 py-3">
                  <CheckCircle2 className="size-4" /> {t("fi.noAlerts")}
                </div>
              ) : (
                <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
                  {alerts.map((a) => (
                    <div key={a.id} className="flex items-center gap-3 py-2.5">
                      <Badge tone={a.severity === "critical" ? "red" : a.severity === "warning" ? "amber" : "sky"}>
                        {t(a.kind === "overdue" ? "fi.alertOverdue" : a.kind === "unusual_income_change" ? "fi.alertUnusualIncome" : "fi.alertUnusualExpense")}
                      </Badge>
                      <div className="min-w-0 grow">
                        <p className="text-xs font-medium text-navy-800 truncate">{a.title}</p>
                        <p className="text-[11px] text-navy-400 truncate">{a.message}</p>
                      </div>
                      {a.amount !== null && <span className="text-xs font-semibold tabular-nums text-rose-600 shrink-0">{fmtMoney(a.amount)}</span>}
                      <Button size="sm" variant="ghost" onClick={() => void dismiss(a.id)} title={t("fi.dismiss")}>
                        <X className="size-3.5 text-navy-400" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
