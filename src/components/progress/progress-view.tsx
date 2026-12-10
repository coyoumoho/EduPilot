"use client";

import { useCallback, useEffect, useState } from "react";
import {
  TrendingDown, TrendingUp, AlertTriangle, BookX, ClipboardCheck, Printer, ChevronRight, Activity, GraduationCap,
} from "lucide-react";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine,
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
 * Progress intelligence view — feed of rule-based insights plus a per-student
 * drill-down (subject averages vs previous term, grade timeline, attendance,
 * homework). Everything shown is computed from recorded data; each insight
 * displays the numbers it was derived from.
 */

interface Insight {
  id: number;
  student_id: number;
  subject_id: number | null;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  status: string;
  computed_at: string;
  first_name?: string;
  last_name?: string;
  student_no?: string;
  class_name?: string | null;
}

interface StudentProgress {
  student: { id: number; student_no: string; first_name: string; last_name: string; name_ar: string | null; class_name: string | null };
  subjects: { subject_id: number; subject_en: string; subject_fr: string; subject_ar: string; current_avg: number | null; previous_avg: number | null; delta: number | null; grades_count: number }[];
  grades: { date: string; title: string | null; score: number; max_score: number; coefficient: number; percent: number; subject_id: number }[];
  attendance: {
    overallRate: number;
    currentMonthRate: number | null;
    previousMonthRate: number | null;
    monthly: { m: string; present: number; absent: number; late: number; excused: number; total: number; rate: number }[];
    totals: { present: number; absent: number; late: number; excused: number };
  };
  homework: { total: number; submitted: number; pending: number; incompletePastDue: number };
  generalAverage: { current: number | null; previous: number | null; delta: number | null };
  insights: { kind: string; severity: string; title: string; message: string }[];
}

const KIND_ICON: Record<string, React.ReactNode> = {
  grade_drop: <TrendingDown className="size-4" />,
  grade_improvement: <TrendingUp className="size-4" />,
  below_pass_mark: <GraduationCap className="size-4" />,
  attendance_decline: <Activity className="size-4" />,
  incomplete_assignments: <BookX className="size-4" />,
};

const KIND_KEY: Record<string, string> = {
  grade_drop: "prog.kind.drop",
  grade_improvement: "prog.kind.improvement",
  below_pass_mark: "prog.kind.below",
  attendance_decline: "prog.kind.attendance",
  incomplete_assignments: "prog.kind.homework",
};

export function ProgressFeed({
  scopeLabel,
  canAcknowledge,
  classes,
}: {
  scopeLabel?: string;
  canAcknowledge: boolean;
  classes: { id: number; name: string }[];
}) {
  const { t, lang, fmtNumber } = useLang();
  const action = useAction();

  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [rules, setRules] = useState<Record<string, string> | null>(null);
  const [severity, setSeverity] = useState("");
  const [classId, setClassId] = useState("");
  const [detail, setDetail] = useState<StudentProgress | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const load = useCallback(async () => {
    const qs = new URLSearchParams();
    if (severity) qs.set("severity", severity);
    if (classId) qs.set("class_id", classId);
    const d = await apiGet<{ insights: Insight[]; rules: Record<string, string> }>(`/api/progress/insights?${qs.toString()}`);
    if (d) {
      setInsights(d.insights ?? []);
      setRules(d.rules ?? null);
    }
  }, [severity, classId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (detailId === null) {
      setDetail(null);
      return;
    }
    void apiGet<StudentProgress>(`/api/progress/student?student_id=${detailId}`).then((d) => d && setDetail(d));
  }, [detailId]);

  const acknowledge = useCallback(
    async (id: number) => {
      const ok = await action(async () => {
        await apiFetch("/api/progress/insights", { method: "POST", body: { action: "acknowledge", id } });
      }, { success: t("prog.acknowledged") });
      if (ok) void load();
    },
    [action, t, load]
  );

  if (detail && detailId) {
    return (
      <div className="animate-slideup space-y-4">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setDetailId(null)}>
            <ChevronRight className="size-3.5 rotate-180" /> {t("prog.back")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.open(`/print/progress/${detailId}`, "_blank")}>
            <Printer className="size-3.5" /> {t("prog.printReport")}
          </Button>
        </div>
        <StudentProgressDetail data={detail} lang={lang} />
      </div>
    );
  }

  const columns: Column<Insight>[] = [
    {
      key: "student",
      header: t("prog.studentProgress"),
      render: (i) => (
        <div className="min-w-0">
          <p className="text-sm font-medium text-navy-900 truncate">
            {i.first_name} {i.last_name}
          </p>
          <p className="text-[10px] text-navy-400 font-mono">{i.student_no}</p>
        </div>
      ),
    },
    {
      key: "class",
      header: t("msg.class"),
      render: (i) => <span className="text-xs text-navy-500">{i.class_name ?? "—"}</span>,
    },
    {
      key: "kind",
      header: t("prog.insights"),
      render: (i) => (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-navy-800">
          {KIND_ICON[i.kind]}
          {t(KIND_KEY[i.kind] ?? i.kind)}
        </span>
      ),
    },
    {
      key: "message",
      header: t("common.details"),
      render: (i) => <span className="text-xs text-navy-500">{i.message}</span>,
    },
    {
      key: "severity",
      header: t("common.status"),
      render: (i) => (
        <Badge tone={i.severity === "critical" ? "red" : i.severity === "warning" ? "amber" : "sky"}>
          {t(`prog.severity.${i.severity}`)}
        </Badge>
      ),
    },
    ...(canAcknowledge
      ? [
          {
            key: "actions",
            header: "",
            render: (i: Insight) => (
              <Button size="sm" variant="outline" onClick={() => void acknowledge(i.id)}>
                {t("prog.acknowledge")}
              </Button>
            ),
          } as Column<Insight>,
        ]
      : []),
  ];

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader
        title={t("prog.title")}
        subtitle={scopeLabel ?? t("prog.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="h-8 w-36">
              <option value="">{t("common.all")}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select value={severity} onChange={(e) => setSeverity(e.target.value)} className="h-8 w-36">
              <option value="">{t("common.all")}</option>
              <option value="critical">{t("prog.severity.critical")}</option>
              <option value="warning">{t("prog.severity.warning")}</option>
              <option value="info">{t("prog.severity.info")}</option>
            </Select>
          </div>
        }
      />

      {rules && (
        <Card>
          <CardHeader title={t("prog.rulesTitle")} />
          <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-2 gap-1.5">
            {Object.entries(rules).map(([k, v]) => (
              <p key={k} className="text-[11px] text-navy-500 flex items-start gap-1.5">
                <span className="text-navy-300">•</span>
                <span>
                  <span className="font-medium text-navy-700">{t(KIND_KEY[k] ?? k)}</span> — {v}
                </span>
              </p>
            ))}
          </div>
        </Card>
      )}

      {insights === null ? (
        <Skeleton className="h-48" />
      ) : insights.length === 0 ? (
        <Card>
          <EmptyState icon={<ClipboardCheck className="size-6" />} title={t("prog.noInsights")} />
        </Card>
      ) : (
        <Card>
          <CardHeader title={t("prog.feed")} subtitle={`${insights.length}`} />
          <DataTable columns={columns} rows={insights} onRowClick={(i) => setDetailId(i.student_id)} />
        </Card>
      )}
    </div>
  );
}

/** Per-student drill-down — shared by the feed and the parent portal. */
export function StudentProgressDetail({ data, lang }: { data: StudentProgress; lang: "ar" | "fr" | "en" }) {
  const { t, fmtNumber } = useLang();

  const subjectName = (s: { subject_en: string; subject_fr: string; subject_ar: string }) =>
    lang === "ar" ? s.subject_ar : lang === "fr" ? s.subject_fr : s.subject_en;

  const subjectBars = data.subjects.map((s) => ({
    name: subjectName(s).slice(0, 10),
    current: s.current_avg ?? 0,
    previous: s.previous_avg ?? 0,
  }));

  const gradeLine = data.grades.map((g) => ({
    date: g.date.slice(5),
    percent: g.percent,
    title: g.title ?? "",
  }));

  const attLine = data.attendance.monthly.map((m) => ({ m: m.m.slice(5), rate: m.rate }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={t("prog.generalAvg")}
          value={data.generalAverage.current !== null ? fmtNumber(data.generalAverage.current, 2) : "—"}
          sub={
            data.generalAverage.delta !== null
              ? `${t("prog.delta")}: ${data.generalAverage.delta > 0 ? "+" : ""}${fmtNumber(data.generalAverage.delta, 2)}`
              : undefined
          }
          tone="navy"
          icon={<GraduationCap className="size-5" />}
        />
        <StatCard
          label={t("prog.attOverall")}
          value={`${data.attendance.overallRate}%`}
          sub={`${t("prog.attMonth")}: ${data.attendance.currentMonthRate !== null ? `${data.attendance.currentMonthRate}%` : "—"}`}
          tone="teal"
          icon={<Activity className="size-5" />}
        />
        <StatCard
          label={t("prog.hwStats")}
          value={`${data.homework.submitted}/${data.homework.total}`}
          sub={`${t("prog.incomplete")}: ${data.homework.incompletePastDue}`}
          tone={data.homework.incompletePastDue >= 3 ? "red" : "green"}
          icon={<ClipboardCheck className="size-5" />}
        />
        <StatCard
          label={t("prog.insights")}
          value={String(data.insights.length)}
          tone={data.insights.length ? "amber" : "green"}
          icon={<AlertTriangle className="size-5" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader title={t("prog.subjectAvg")} />
          <div className="px-2 pb-3">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={subjectBars} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 20]} tick={{ fontSize: 10 }} />
                <Tooltip />
                <ReferenceLine y={10} stroke="#f59e0b" strokeDasharray="4 2" />
                <Bar dataKey="previous" fill="#5d8bb1" radius={[3, 3, 0, 0]} />
                <Bar dataKey="current" fill="#14a687" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("prog.trend")} />
          <div className="px-2 pb-3">
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={gradeLine} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Line type="monotone" dataKey="percent" stroke="#2b5680" strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("prog.attStats")} subtitle={`${t("prog.attOverall")}: ${data.attendance.overallRate}%`} />
          <div className="px-2 pb-3">
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={attLine} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-line)" />
                <XAxis dataKey="m" tick={{ fontSize: 10 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                <Tooltip />
                <ReferenceLine y={80} stroke="#f59e0b" strokeDasharray="4 2" />
                <Line type="monotone" dataKey="rate" stroke="#e11d48" strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("prog.insights")} />
          <div className="px-4 pb-4 divide-y divide-[var(--color-line)]">
            {data.insights.length === 0 && <EmptyState title={t("prog.noInsights")} />}
            {data.insights.map((i, idx) => (
              <div key={idx} className="py-2.5 flex items-start gap-2">
                <span className="mt-0.5 shrink-0 text-navy-500">{KIND_ICON[i.kind]}</span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-navy-800">{t(KIND_KEY[i.kind] ?? i.kind)}</p>
                  <p className="text-xs text-navy-500">{i.message}</p>
                </div>
                <Badge tone={i.severity === "critical" ? "red" : i.severity === "warning" ? "amber" : "sky"} className="ms-auto shrink-0">
                  {t(`prog.severity.${i.severity}`)}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
