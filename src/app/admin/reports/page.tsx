"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Users, BookOpen, ClipboardCheck, TrendingUp, Briefcase, Wallet, ReceiptText, BarChart3, PiggyBank, GraduationCap, Download, Printer, Play,
} from "lucide-react";
import type { ReactNode } from "react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, EmptyState, Skeleton } from "@/components/ui/stat";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Select, FormRow } from "@/components/ui/field";
import { apiGet } from "@/lib/offline";

type ReportType =
  | "students" | "class-list" | "attendance" | "performance" | "workload"
  | "collection" | "outstanding" | "expenses" | "income" | "academic";

interface ColDef {
  key: string;
  label: string;
  kind?: "text" | "num" | "money" | "pct" | "date";
}

interface Params {
  classId: string;
  termId: string;
  yearId: string;
  from: string;
  to: string;
}

const MONTH_DEFAULT = () => {
  const d = new Date();
  const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  return { from: m, to: m };
};

const NEEDS_CLASS: ReportType[] = ["students", "class-list", "attendance", "performance", "outstanding"];
const NEEDS_MONTHS: ReportType[] = ["attendance", "collection", "expenses", "income"];
const NEEDS_TERM: ReportType[] = ["performance", "academic"];

export default function ReportsPage() {
  const { t, lang, fmtDate, fmtNumber, fmtMoney } = useLang();
  const [type, setType] = useState<ReportType | null>(null);
  const [params, setParams] = useState<Params>({ classId: "", termId: "", yearId: "", from: MONTH_DEFAULT().from, to: MONTH_DEFAULT().to });
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [terms, setTerms] = useState<{ id: number; name: string; academic_year_id: number }[]>([]);
  const [years, setYears] = useState<{ id: number; name: string }[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [extra, setExtra] = useState<{ repeated?: Record<string, unknown>[] }>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiGet<{
      classes: { id: number; name: string }[];
      terms: { id: number; name: string; academic_year_id: number }[];
      years: { id: number; name: string }[];
      currentYear: number;
    }>("/api/academics/options").then((d) => {
      if (d) {
        setClasses(d.classes ?? []);
        setTerms(d.terms ?? []);
        setYears(d.years ?? []);
        setParams((p) => ({ ...p, yearId: String(d.currentYear ?? "") }));
      }
    });
  }, []);

  const monthOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 18; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push({
        value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat(lang === "ar" ? "ar-MA-u-nu-latn" : lang, { month: "long", year: "numeric" }).format(d),
      });
    }
    return out;
  }, [lang]);

  // ---- per-type configuration -------------------------------------------

  const cards: { type: ReportType; title: string; icon: ReactNode; tone: string }[] = [
    { type: "students", title: t("rep.students"), icon: <Users className="size-5" />, tone: "bg-navy-50 text-navy-700" },
    { type: "class-list", title: t("rep.classList"), icon: <BookOpen className="size-5" />, tone: "bg-teal-50 text-teal-700" },
    { type: "attendance", title: t("rep.attendance"), icon: <ClipboardCheck className="size-5" />, tone: "bg-emerald-50 text-emerald-700" },
    { type: "performance", title: t("rep.performance"), icon: <TrendingUp className="size-5" />, tone: "bg-amber-50 text-amber-600" },
    { type: "workload", title: t("rep.workload"), icon: <Briefcase className="size-5" />, tone: "bg-violet-50 text-violet-700" },
    { type: "collection", title: t("rep.collection"), icon: <Wallet className="size-5" />, tone: "bg-sky-50 text-sky-700" },
    { type: "outstanding", title: t("rep.outstanding"), icon: <ReceiptText className="size-5" />, tone: "bg-rose-50 text-rose-600" },
    { type: "expenses", title: t("rep.expenses"), icon: <PiggyBank className="size-5" />, tone: "bg-orange-50 text-orange-600" },
    { type: "income", title: t("rep.income"), icon: <BarChart3 className="size-5" />, tone: "bg-lime-50 text-lime-700" },
    { type: "academic", title: t("rep.academic"), icon: <GraduationCap className="size-5" />, tone: "bg-indigo-50 text-indigo-600" },
  ];

  const columns: Record<ReportType, ColDef[]> = {
    students: [
      { key: "student_no", label: t("students.studentNo") },
      { key: "name", label: t("common.name") },
      { key: "gender", label: t("common.gender") },
      { key: "class_name", label: t("students.class") },
      { key: "level_name", label: t("students.gradeLevel") },
      { key: "birth_date", label: t("students.birthDate"), kind: "date" },
      { key: "status", label: t("common.status") },
    ],
    "class-list": [
      { key: "student_no", label: t("students.studentNo") },
      { key: "name", label: t("common.name") },
      { key: "gender", label: t("common.gender") },
      { key: "birth_date", label: t("students.birthDate"), kind: "date" },
    ],
    attendance: [
      { key: "class_name", label: t("tt.class") },
      { key: "date", label: t("common.date"), kind: "date" },
      { key: "present", label: t("att.presentCount"), kind: "num" },
      { key: "absent", label: t("att.absentCount"), kind: "num" },
      { key: "late", label: t("att.lateCount"), kind: "num" },
      { key: "excused", label: t("att.excusedCount"), kind: "num" },
      { key: "rate", label: t("att.rate"), kind: "pct" },
    ],
    performance: [
      { key: "class_name", label: t("tt.class") },
      { key: "student_no", label: t("students.studentNo") },
      { key: "name", label: t("common.name") },
      { key: "general_average", label: t("gr.generalAvg"), kind: "num" },
      { key: "class_average", label: t("gr.classAvg"), kind: "num" },
    ],
    workload: [
      { key: "teacher", label: t("nav.teachers") },
      { key: "classes", label: t("rep.classesCount"), kind: "num" },
      { key: "subjects", label: t("rep.subjectsCount"), kind: "num" },
      { key: "weekly_hours", label: t("rep.weeklyHours"), kind: "num" },
    ],
    collection: [
      { key: "month", label: t("rep.month") },
      { key: "invoiced", label: t("dash.invoicedTotal"), kind: "money" },
      { key: "collected", label: t("dash.collectedTotal"), kind: "money" },
      { key: "rate_percent", label: t("dash.collectionRate"), kind: "pct" },
    ],
    outstanding: [
      { key: "student_no", label: t("students.studentNo") },
      { key: "name", label: t("common.name") },
      { key: "class_name", label: t("students.class") },
      { key: "invoiced", label: t("inv.total"), kind: "money" },
      { key: "paid", label: t("inv.paidAmount"), kind: "money" },
      { key: "remaining", label: t("inv.remaining"), kind: "money" },
    ],
    expenses: [
      { key: "category", label: t("exp.category") },
      { key: "n", label: t("rep.entries"), kind: "num" },
      { key: "total", label: t("common.total"), kind: "money" },
    ],
    income: [
      { key: "month", label: t("rep.month") },
      { key: "cash", label: t("pay.cash"), kind: "money" },
      { key: "cheque", label: t("pay.cheque"), kind: "money" },
      { key: "transfer", label: t("pay.transfer"), kind: "money" },
      { key: "card", label: t("pay.card"), kind: "money" },
      { key: "other", label: t("pay.otherMethod"), kind: "money" },
      { key: "total", label: t("common.total"), kind: "money" },
    ],
    academic: [
      { key: "class_name", label: t("tt.class") },
      { key: "average", label: t("gr.generalAvg"), kind: "num" },
      { key: "min", label: t("rep.min"), kind: "num" },
      { key: "max", label: t("rep.max"), kind: "num" },
      { key: "top3_students", label: t("rep.top3") },
      { key: "attendance_rate_percent", label: t("att.rate"), kind: "pct" },
    ],
  };

  const query = useMemo(() => {
    const qs = new URLSearchParams({ type: type ?? "" });
    if (params.classId) qs.set("class_id", params.classId);
    if (params.termId) qs.set("term_id", params.termId);
    if (params.yearId) qs.set("academic_year_id", params.yearId);
    if (NEEDS_MONTHS.includes(type as ReportType)) {
      qs.set("from", params.from);
      qs.set("to", params.to);
    }
    return qs;
  }, [type, params]);

  async function generate() {
    if (!type) return;
    setLoading(true);
    setRows(null);
    const d = await apiGet<{ rows: Record<string, unknown>[]; repeated?: Record<string, unknown>[] }>(`/api/reports?${query}`);
    let list = d?.rows ?? [];
    if (type === "students" || type === "class-list") {
      list = list.map((r) => ({
        ...r,
        name: `${String(r.last_name ?? "")} ${String(r.first_name ?? "")}`.trim(),
      }));
    }
    setRows(list);
    setExtra({ repeated: d?.repeated });
    setLoading(false);
  }

  function cell(row: Record<string, unknown>, col: ColDef): ReactNode {
    const v = row[col.key];
    if (v === null || v === undefined) return <span className="text-navy-300">—</span>;
    switch (col.kind) {
      case "num":
        return <span className="tabular-nums">{fmtNumber(Number(v), 2)}</span>;
      case "money":
        return <span className="tabular-nums">{fmtMoney(Number(v))}</span>;
      case "pct":
        return <Badge tone={Number(v) >= 80 ? "green" : Number(v) >= 50 ? "amber" : "red"}>{fmtNumber(Number(v), 1)}%</Badge>;
      case "date":
        return <span>{fmtDate(String(v))}</span>;
      default: {
        if (col.key === "gender") return <span>{t(v === "male" ? "common.male" : "common.female")}</span>;
        if (col.key === "status") return <Badge tone="green">{t("students.statusActive")}</Badge>;
        if (col.key === "category") return <span>{t(`exp.${String(v)}`)}</span>;
        if (col.key === "name") {
          const no = String(row.student_no ?? "");
          return <span className="font-medium text-navy-900">{String(v)} <span className="font-mono text-[10px] text-navy-300">{no}</span></span>;
        }
        return <span>{String(v)}</span>;
      }
    }
  }

  return (
    <div>
      <PageHeader title={t("rep.title")} subtitle={type ? cards.find((c) => c.type === type)?.title : undefined} />

      <div className="no-print">
        <p className="text-xs font-semibold text-navy-700 mb-2.5">{t("rep.chooseType")}</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {cards.map((c) => (
            <button
              key={c.type}
              onClick={() => { setType(c.type); setRows(null); setExtra({}); }}
              className={`text-start rounded-2xl border p-4 transition-all hover:shadow-[var(--shadow-card)] ${
                type === c.type ? "border-teal-400 bg-teal-50/50 ring-1 ring-teal-200" : "border-[var(--color-line)] bg-white"
              }`}
            >
              <div className={`size-10 rounded-xl flex items-center justify-center mb-2.5 ${c.tone}`}>{c.icon}</div>
              <p className="text-xs font-semibold text-navy-900 leading-snug">{c.title}</p>
            </button>
          ))}
        </div>
      </div>

      {type && (
        <Card className="no-print mt-5">
          <CardHeader title={t("rep.parameters")} />
          <CardBody>
            <FormRow cols={4}>
              {NEEDS_CLASS.includes(type) && (
                <Field label={t("rep.paramClass")}>
                  <Select value={params.classId} onChange={(e) => setParams({ ...params, classId: e.target.value })}>
                    <option value="">{type === "class-list" ? t("common.select") : t("common.allItems")}</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
              )}
              {NEEDS_MONTHS.includes(type) && (
                <>
                  <Field label={t("rep.paramMonthFrom")}>
                    <Select value={params.from} onChange={(e) => setParams({ ...params, from: e.target.value })}>
                      {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </Select>
                  </Field>
                  <Field label={t("rep.paramMonthTo")}>
                    <Select value={params.to} onChange={(e) => setParams({ ...params, to: e.target.value })}>
                      {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </Select>
                  </Field>
                </>
              )}
              {NEEDS_TERM.includes(type) && (
                <Field label={t("rep.paramTerm")}>
                  <Select value={params.termId} onChange={(e) => setParams({ ...params, termId: e.target.value })}>
                    <option value="">{t("common.allItems")}</option>
                    {terms.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
                  </Select>
                </Field>
              )}
              {(type === "performance" || type === "academic") && (
                <Field label={t("rep.paramYear")}>
                  <Select value={params.yearId} onChange={(e) => setParams({ ...params, yearId: e.target.value })}>
                    {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                  </Select>
                </Field>
              )}
              <div className="flex items-end">
                <Button onClick={generate} loading={loading}>
                  <Play className="size-3.5" /> {t("rep.generate")}
                </Button>
              </div>
            </FormRow>
          </CardBody>
        </Card>
      )}

      {type && (rows || loading) && (
        <Card className="mt-5">
          <CardHeader
            title={cards.find((c) => c.type === type)?.title}
            subtitle={rows ? t("common.results", { n: rows.length }) : undefined}
            actions={
              <>
                <Button variant="outline" size="sm" onClick={() => window.open(`/api/reports?${query}&format=csv`, "_blank")}>
                  <Download className="size-3.5" /> {t("rep.exportCSV")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  <Printer className="size-3.5" /> {t("rep.printPDF")}
                </Button>
              </>
            }
          />
          <CardBody className="p-0">
            {loading ? (
              <div className="p-4 space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9" />)}</div>
            ) : !rows || rows.length === 0 ? (
              <EmptyState title={t("rep.noResults")} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] text-navy-500 text-xs">
                      {columns[type].map((col) => (
                        <th key={col.key} className="px-4 py-2.5 text-start font-medium whitespace-nowrap">{col.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, i) => (
                      <tr key={i} className="border-b border-[var(--color-line)] last:border-0 hover:bg-navy-50/50">
                        {columns[type].map((col) => (
                          <td key={col.key} className="px-4 py-2.5 text-xs text-navy-700 whitespace-nowrap">
                            {cell(row, col)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {type === "attendance" && extra.repeated && extra.repeated.length > 0 && (
              <div className="border-t border-[var(--color-line)] p-4">
                <p className="text-xs font-semibold text-rose-600 mb-2">{t("att.repeatedAbsences")}</p>
                <div className="flex flex-wrap gap-2">
                  {extra.repeated.map((r, i) => (
                    <Badge key={i} tone="red">
                      {String(r.first_name)} {String(r.last_name)} · {String(r.class_name)} · {t("att.absenceCount", { n: Number(r.absences) })}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
