"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarCheck, ClipboardCheck } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { PageHeader, StatCard, Skeleton, EmptyState } from "@/components/ui/stat";
import { apiGet } from "@/lib/offline";

/** Selected child: the ?child= param first, then ChildSwitcher's localStorage. */
function useSelectedChild(): number | null {
  const params = useSearchParams();
  const urlChild = Number(params.get("child")) || null;
  const [stored, setStored] = useState<number | null>(null);
  useEffect(() => {
    try {
      setStored(Number(localStorage.getItem("edupilot_child")) || null);
    } catch {}
  }, []);
  return urlChild ?? stored;
}

interface ChildAttendance {
  student: { full_name: string; class_name: string | null };
  attendance: {
    month: { present: number; absent: number; late: number; excused: number; month: string; rate: number };
    history: { id: number; date: string; status: string; reason: string | null }[];
  };
}

const STATUS_TONE: Record<string, Tone> = { present: "green", absent: "red", late: "amber", excused: "gray" };
const STATUS_KEY: Record<string, string> = {
  present: "att.present", absent: "att.absent", late: "att.late", excused: "att.excused",
};

export default function ParentAttendancePage() {
  const { t, fmtDate, fmtNumber } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<ChildAttendance | null>(null);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    apiGet<ChildAttendance>(`/api/parent/child/${childId}`).then((d) => d && setData(d));
  }, [childId]);

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  const month = data.attendance.month;
  const history = data.attendance.history;

  return (
    <div className="animate-slideup">
      <PageHeader title={t("att.title")} subtitle={`${data.student.full_name} · ${t("common.thisMonth")}`} />

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-4">
        <StatCard label={t("att.rate")} value={`${fmtNumber(month.rate, 1)}%`} icon={<CalendarCheck className="size-5" />} tone="teal" />
        <StatCard label={t("att.presentCount")} value={fmtNumber(month.present)} tone="green" />
        <StatCard label={t("att.absentCount")} value={fmtNumber(month.absent)} tone="red" />
        <StatCard label={t("att.lateCount")} value={fmtNumber(month.late)} tone="amber" />
        <StatCard label={t("att.excusedCount")} value={fmtNumber(month.excused)} tone="navy" />
      </div>

      <Card>
        <CardHeader title={t("att.history")} actions={<ClipboardCheck className="size-4 text-navy-300" />} />
        <div className="divide-y divide-[var(--color-line)] max-h-[28rem] overflow-y-auto">
          {history.length === 0 && <EmptyState title={t("att.noRecords")} />}
          {history.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="text-xs text-navy-700 shrink-0 tabular-nums">{fmtDate(r.date)}</span>
              <Badge tone={STATUS_TONE[r.status] ?? "gray"}>{t(STATUS_KEY[r.status] ?? "") || r.status}</Badge>
              <span className="text-xs text-navy-500 truncate min-w-0 ms-auto text-end">
                {r.reason ? r.reason : "—"}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
