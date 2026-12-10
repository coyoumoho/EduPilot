"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Users, UserCog, School, UserCheck, UserX, Clock, TrendingUp, Wallet, ReceiptText, Landmark, Scale,
} from "lucide-react";
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from "recharts";
import { useLang } from "@/components/providers/lang-provider";
import { StatCard, Skeleton, PageHeader } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/field";
import { apiGet } from "@/lib/offline";

interface AdminDashboard {
  kpis: {
    totalStudents: number; totalTeachers: number; totalClasses: number;
    presentToday: number; absentToday: number; lateToday: number;
    monthlyRevenue: number; monthlyExpenses: number; outstanding: number; netResult: number; month: string;
  };
  charts: {
    enrollment: { m: string; n: number }[];
    attendanceWeekly: { w: string; rate: number; absent: number }[];
    revenueByMonth: { m: string; revenue: number; expenses: number }[];
    collectionByMonth: { m: string; invoiced: number; collected: number; rate: number }[];
    expensesByCategory: { category: string; total: number }[];
    performanceByClass: { class_name: string; avg: number }[];
    classDistribution: { name: string; students: number }[];
  };
  recentActivities: { action: string; entity: string; created_at: string; full_name: string | null }[];
  upcoming: { title: string; publish_date: string; priority: string }[];
  pendingTasks: { classesWithoutAttendance: number; overdueInvoices: number };
}

const PALETTE = ["#2b5680", "#14a687", "#5d8bb1", "#f59e0b", "#8f5d8bb1", "#7c3aed", "#e11d48", "#0ea5e9"];

export default function AdminDashboardPage() {
  const { t, fmtNumber, fmtMoney, fmtDate, lang } = useLang();
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [years, setYears] = useState<{ id: number; name: string }[]>([]);
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [filter, setFilter] = useState({ year: "", month: "", class_id: "" });

  useEffect(() => {
    apiGet<{ years: { id: number; name: string }[]; classes: { id: number; name: string }[] }>("/api/academics/options")
      .then((d) => {
        if (d) {
          setYears(d.years ?? []);
          setClasses(d.classes ?? []);
          setFilter((f) => ({ ...f, year: String(d.years?.[0]?.id ?? "") }));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const qs = new URLSearchParams();
    if (filter.year) qs.set("year", filter.year);
    if (filter.month) qs.set("month", filter.month);
    if (filter.class_id) qs.set("class_id", filter.class_id);
    setData(null);
    apiGet<AdminDashboard>(`/api/dashboard/admin?${qs.toString()}`).then((d) => d && setData(d));
  }, [filter]);

  const monthOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push({
        value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        label: new Intl.DateTimeFormat(lang === "ar" ? "ar-MA-u-nu-latn" : lang, { month: "long", year: "numeric" }).format(d),
      });
    }
    return out;
  }, [lang]);

  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }

  const k = data.kpis;
  return (
    <div className="animate-slideup">
      <PageHeader title={t("nav.dashboard")} subtitle={t("dash.month") + ": " + k.month} />

      {/* filters */}
      <div className="flex flex-wrap items-center gap-2 mb-5">
        <Select className="w-40" value={filter.year} onChange={(e) => setFilter({ ...filter, year: e.target.value })}>
          {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
        </Select>
        <Select className="w-44" value={filter.month} onChange={(e) => setFilter({ ...filter, month: e.target.value })}>
          <option value="">{t("common.thisMonth")}</option>
          {monthOptions.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
        <Select className="w-32" value={filter.class_id} onChange={(e) => setFilter({ ...filter, class_id: e.target.value })}>
          <option value="">{t("common.allItems")}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <StatCard label={t("dash.totalStudents")} value={fmtNumber(k.totalStudents)} icon={<Users className="size-5" />} />
        <StatCard label={t("dash.totalTeachers")} value={fmtNumber(k.totalTeachers)} icon={<UserCog className="size-5" />} tone="teal" />
        <StatCard label={t("dash.totalClasses")} value={fmtNumber(k.totalClasses)} icon={<School className="size-5" />} />
        <StatCard label={t("dash.presentToday")} value={fmtNumber(k.presentToday)} icon={<UserCheck className="size-5" />} tone="green" />
        <StatCard label={t("dash.absentToday")} value={fmtNumber(k.absentToday)} icon={<UserX className="size-5" />} tone="red" />
        <StatCard label={t("dash.lateToday")} value={fmtNumber(k.lateToday)} icon={<Clock className="size-5" />} tone="amber" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 mt-4">
        <StatCard label={t("dash.monthlyRevenue")} value={fmtMoney(k.monthlyRevenue)} icon={<Wallet className="size-5" />} tone="green" />
        <StatCard label={t("dash.monthlyExpenses")} value={fmtMoney(k.monthlyExpenses)} icon={<Landmark className="size-5" />} tone="red" />
        <StatCard label={t("dash.outstanding")} value={fmtMoney(k.outstanding)} icon={<ReceiptText className="size-5" />} tone="amber" />
        <StatCard label={t("dash.netResult")} value={fmtMoney(k.netResult)} icon={<Scale className="size-5" />} tone={k.netResult >= 0 ? "teal" : "red"} />
        <StatCard
          label={t("dash.attendanceRate")}
          value={`${fmtNumber(k.presentToday + k.absentToday + k.lateToday > 0 ? (k.presentToday * 100) / Math.max(1, k.presentToday + k.absentToday + k.lateToday) : 0, 1)}%`}
          icon={<TrendingUp className="size-5" />}
        />
        <StatCard
          label={t("dash.avgGrade")}
          value={fmtNumber(
            data.charts.performanceByClass.length
              ? data.charts.performanceByClass.reduce((a, c) => a + c.avg, 0) / data.charts.performanceByClass.length
              : null,
            2
          )}
          icon={<School className="size-5" />}
          tone="teal"
        />
      </div>

      {/* charts grid */}
      <div className="grid lg:grid-cols-2 gap-4 mt-6">
        <Card>
          <CardHeader title={t("dash.charts.enrollment")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.charts.enrollment}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="m" tick={{ fontSize: 11, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} allowDecimals={false} />
                <Tooltip />
                <Line type="monotone" dataKey="n" name={t("dash.totalStudents")} stroke="#2b5680" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("dash.charts.attendance")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts.attendanceWeekly}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="w" tick={{ fontSize: 10, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} domain={[0, 100]} />
                <Tooltip />
                <Bar dataKey="rate" name={`${t("dash.attendanceRate")} (%)`} fill="#14a687" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("dash.charts.revenue")} subtitle={t("dash.charts.expenses")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts.revenueByMonth}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="m" tick={{ fontSize: 10, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} />
                <Tooltip formatter={(value) => fmtMoney(Number(value ?? 0))} />
                <Legend />
                <Bar dataKey="revenue" name={t("dash.monthlyRevenue")} fill="#0d8570" radius={[4, 4, 0, 0]} />
                <Bar dataKey="expenses" name={t("dash.monthlyExpenses")} fill="#e11d48" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("dash.charts.collection")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts.collectionByMonth}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="m" tick={{ fontSize: 10, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="invoiced" name={t("dash.invoicedTotal")} fill="#2b5680" radius={[4, 4, 0, 0]} />
                <Bar dataKey="collected" name={t("dash.collectedTotal")} fill="#14a687" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("dash.charts.expenses")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data.charts.expensesByCategory} dataKey="total" nameKey="category" outerRadius="80%" label={(e) => t(`exp.${String(e.name)}`)}>
                  {data.charts.expensesByCategory.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => fmtMoney(Number(value ?? 0))} />
                <Legend formatter={(v) => t(`exp.${v}`)} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader title={t("dash.charts.performance")} />
          <div className="p-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts.performanceByClass}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5eaf1" />
                <XAxis dataKey="class_name" tick={{ fontSize: 11, fill: "#5d8bb1" }} />
                <YAxis tick={{ fontSize: 11, fill: "#5d8bb1" }} domain={[0, 20]} />
                <Tooltip />
                <Bar dataKey="avg" name={t("dash.avgGrade")} fill="#2b5680" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* lists */}
      <div className="grid lg:grid-cols-3 gap-4 mt-6">
        <Card>
          <CardHeader title={t("dash.recentActivities")} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.recentActivities.length === 0 && <p className="p-4 text-xs text-navy-400">{t("dash.noActivities")}</p>}
            {data.recentActivities.map((a, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                <Badge tone="navy">{a.action}</Badge>
                <span className="text-xs text-navy-700 truncate grow">{a.entity ?? "—"}{a.full_name ? ` · ${a.full_name}` : ""}</span>
                <span className="text-[10px] text-navy-300 shrink-0">{fmtDate(a.created_at)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title={t("dash.upcomingEvents")} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.upcoming.length === 0 && <p className="p-4 text-xs text-navy-400">{t("dash.noEvents")}</p>}
            {data.upcoming.map((a, i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                {a.priority === "urgent" ? <Badge tone="red">{t("ann.urgent")}</Badge> : <Badge tone="gray">{t("ann.normal")}</Badge>}
                <span className="text-xs text-navy-700 truncate grow">{a.title}</span>
                <span className="text-[10px] text-navy-300 shrink-0">{fmtDate(a.publish_date)}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title={t("dash.pendingTasks")} />
          <div className="divide-y divide-[var(--color-line)]">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-xs text-navy-600">{t("dash.notTaken")}</span>
              <Badge tone={data.pendingTasks.classesWithoutAttendance > 0 ? "amber" : "green"}>{fmtNumber(data.pendingTasks.classesWithoutAttendance)}</Badge>
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-xs text-navy-600">{t("inv.overdue")}</span>
              <Badge tone={data.pendingTasks.overdueInvoices > 0 ? "red" : "green"}>{fmtNumber(data.pendingTasks.overdueInvoices)}</Badge>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
