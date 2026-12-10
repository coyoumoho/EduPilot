"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, AlertTriangle, Users } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, StatCard, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Select } from "@/components/ui/field";
import { apiGet } from "@/lib/offline";

interface DayRow { id: string; date: string; class_name: string; present: number; absent: number; late: number; excused: number; total: number }
interface Absentee { id: number; student_id: number; full_name: string; class_name: string; absences: number; last_date: string }

export default function AdminAttendancePage() {
  const { t, fmtDate, fmtNumber } = useLang();
  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState<DayRow[]>([]);
  const [absentees, setAbsentees] = useState<Absentee[]>([]);
  const [totals, setTotals] = useState({ present: 0, absent: 0, late: 0, excused: 0, rate: 0 });

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => d && setClasses(d.classes ?? []));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ month });
    if (classId) qs.set("class_id", classId);
    const d = await apiGet<{ days: DayRow[]; absentees: Absentee[]; totals: typeof totals }>(`/api/attendance/overview?${qs}`);
    setDays((d?.days ?? []).map((x) => ({ ...x, id: `${x.date}-${x.class_name}` })));
    setAbsentees((d?.absentees ?? []).map((x) => ({ ...x, id: x.student_id })));
    setTotals(d?.totals ?? { present: 0, absent: 0, late: 0, excused: 0, rate: 0 });
    setLoading(false);
  }, [month, classId]);

  useEffect(() => { void load(); }, [load]);

  const dayColumns: Column<DayRow>[] = [
    { key: "date", header: t("common.date"), render: (r) => <span className="text-xs">{fmtDate(r.date)}</span>, sortValue: (r) => r.date },
    { key: "class", header: t("students.class"), render: (r) => <span className="text-xs">{r.class_name}</span> },
    { key: "present", header: t("att.presentCount"), render: (r) => <Badge tone="green">{fmtNumber(r.present)}</Badge>, sortValue: (r) => r.present },
    { key: "late", header: t("att.lateCount"), render: (r) => <Badge tone="amber">{fmtNumber(r.late)}</Badge> },
    { key: "absent", header: t("att.absentCount"), render: (r) => <Badge tone="red">{fmtNumber(r.absent)}</Badge> },
    { key: "excused", header: t("att.excusedCount"), render: (r) => <Badge tone="sky">{fmtNumber(r.excused)}</Badge> },
    { key: "rate", header: t("att.rate"), render: (r) => <span className="text-xs font-medium">{r.total ? Math.round((r.present / r.total) * 100) : 0}%</span>, sortValue: (r) => (r.total ? r.present / r.total : 0) },
  ];

  const absenteeColumns: Column<Absentee>[] = [
    { key: "name", header: t("att.student"), render: (r) => <span className="text-xs font-medium">{r.full_name}</span> },
    { key: "class", header: t("students.class"), render: (r) => <span className="text-xs">{r.class_name}</span> },
    { key: "count", header: t("att.absentCount"), render: (r) => <Badge tone={r.absences >= 5 ? "red" : "amber"}>{fmtNumber(r.absences)}</Badge>, sortValue: (r) => r.absences },
    { key: "last", header: t("dash.notTaken"), render: (r) => <span className="text-xs">{fmtDate(r.last_date)}</span>, sortValue: (r) => r.last_date },
  ];

  return (
    <div>
      <PageHeader
        title={t("att.title")}
        subtitle={t("att.overview")}
        actions={
          <Button variant="outline" size="sm" onClick={() => window.open(`/api/reports?type=attendance&format=csv&month=${month}${classId ? `&class_id=${classId}` : ""}`, "_blank")}>
            {t("common.export")}
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2 mb-5">
        <Select className="w-40" value={month} onChange={(e) => setMonth(e.target.value)}>
          {Array.from({ length: 12 }).map((_, i) => {
            const d = new Date();
            d.setDate(1);
            d.setMonth(d.getMonth() - i);
            const val = d.toISOString().slice(0, 7);
            return <option key={val} value={val}>{val}</option>;
          })}
        </Select>
        <Select className="w-40" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">{t("common.allItems")}</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
        <StatCard label={t("att.presentCount")} value={fmtNumber(totals.present)} icon={<Users className="size-5" />} tone="green" />
        <StatCard label={t("att.absentCount")} value={fmtNumber(totals.absent)} icon={<Users className="size-5" />} tone="red" />
        <StatCard label={t("att.lateCount")} value={fmtNumber(totals.late)} icon={<Users className="size-5" />} tone="amber" />
        <StatCard label={t("att.excusedCount")} value={fmtNumber(totals.excused)} icon={<Users className="size-5" />} />
        <StatCard label={t("att.rate")} value={`${fmtNumber(totals.rate, 1)}%`} icon={<CalendarDays className="size-5" />} tone="teal" />
      </div>

      <Card className="mb-6">
        <CardHeader title={t("att.history")} subtitle={month} />
        <DataTable rows={days} columns={dayColumns} loading={loading} emptyMessage={t("att.noRecords")} pageSize={12} />
      </Card>

      <Card>
        <CardHeader title={t("att.repeatedAbsences")} actions={<AlertTriangle className="size-4 text-amber-500" />} />
        {absentees.length === 0 && !loading ? (
          <EmptyState title={t("dash.noTasks")} />
        ) : (
          <DataTable rows={absentees} columns={absenteeColumns} loading={loading} emptyMessage={t("att.noRecords")} pageSize={10} />
        )}
      </Card>
    </div>
  );
}
