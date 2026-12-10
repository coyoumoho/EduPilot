"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CalendarClock, ClipboardCheck, ClipboardList, Megaphone, NotebookPen, Wallet, UserRound,
} from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton, EmptyState } from "@/components/ui/stat";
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

interface DashboardData {
  child: {
    id: number;
    student_no: string;
    class_id: number | null;
    full_name: string;
    class_name: string | null;
    level_name: string | null;
  } | null;
  today_sessions: { id: number; start_time: string; end_time: string; room: string | null; subject_name: string; teacher_name: string }[];
  attendance_month: { present: number; absent: number; late: number; excused: number; month: string; rate: number };
  recent_grades: { id: number; title: string | null; score: number; max_score: number; exam_date: string; subject_name: string }[];
  homework_due: { id: number; title: string; due_date: string; subject_name: string }[];
  finance: { outstanding: number; payments: { id: number; receipt_no: string; amount: number; method: string; payment_date: string }[] };
  announcements: { id: number; title: string; body: string; priority: string; publish_date: string; author_name: string | null; class_name: string | null }[];
  observations: { id: number; date: string; category: string; note: string; subject_name: string | null; teacher_name: string }[];
}

export default function ParentDashboardPage() {
  const { t, fmtDate, fmtMoney, fmtNumber } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<DashboardData | null>(null);

  useEffect(() => {
    setData(null);
    const qs = childId ? `?child=${childId}` : "";
    apiGet<DashboardData>(`/api/dashboard/parent${qs}`).then((d) => d && setData(d));
  }, [childId]);

  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20" />
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44" />)}
        </div>
      </div>
    );
  }

  if (!data.child) {
    return <EmptyState icon={<UserRound className="size-6" />} title={t("pdash.noChildren")} />;
  }

  const child = data.child;
  const att = data.attendance_month;
  const initials = child.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("");

  return (
    <div className="animate-slideup">
      {/* child header */}
      <Card className="mb-4">
        <div className="p-4 sm:p-5 flex items-center gap-4">
          <span className="size-14 rounded-2xl bg-navy-900 text-white text-lg font-semibold flex items-center justify-center shrink-0">
            {initials}
          </span>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-semibold text-navy-900 font-display truncate">{child.full_name}</h1>
            <p className="text-xs text-navy-400 mt-0.5 truncate">
              {t("pdash.child")} · {child.class_name ?? "—"}
              {child.level_name ? ` · ${child.level_name}` : ""} · <span className="font-mono">{child.student_no}</span>
            </p>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* today's schedule */}
        <Card>
          <CardHeader title={t("pdash.todaySchedule")} actions={<CalendarClock className="size-4 text-navy-300" />} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.today_sessions.length === 0 && <EmptyState title={t("pdash.noSchedule")} />}
            {data.today_sessions.map((s) => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                <span dir="ltr" className="text-xs font-mono font-medium text-teal-700 bg-teal-50 rounded-lg px-2 py-1 shrink-0">
                  {s.start_time}
                </span>
                <div className="min-w-0 grow">
                  <p className="text-xs font-medium text-navy-900 truncate">{s.subject_name}</p>
                  <p className="text-[10px] text-navy-400 truncate">
                    {s.teacher_name}{s.room ? ` · ${s.room}` : ""}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* attendance this month */}
        <Card>
          <CardHeader title={t("pdash.attendanceSummary")} actions={<ClipboardCheck className="size-4 text-navy-300" />} />
          <div className="p-4">
            <p className="text-2xl font-semibold text-navy-900 tabular-nums">
              {fmtNumber(att.rate, 1)}%
              <span className="text-xs font-normal text-navy-400 ms-1.5">{t("att.rate")}</span>
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Badge tone="green">{t("att.presentCount")}: {fmtNumber(att.present)}</Badge>
              <Badge tone="red">{t("att.absentCount")}: {fmtNumber(att.absent)}</Badge>
              <Badge tone="amber">{t("att.lateCount")}: {fmtNumber(att.late)}</Badge>
              <Badge tone="gray">{t("att.excusedCount")}: {fmtNumber(att.excused)}</Badge>
            </div>
            <p className="mt-3 text-[11px] text-navy-400">
              {att.absent + att.late === 0 ? t("pdash.allPresent") : t("pdash.absences", { n: att.absent + att.late })}
            </p>
          </div>
        </Card>

        {/* recent grades */}
        <Card>
          <CardHeader title={t("pdash.recentGrades")} actions={<Link href="/parent/grades" className="text-[11px] text-teal-700 hover:underline">{t("common.viewAll")}</Link>} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.recent_grades.length === 0 && <EmptyState title={t("gr.noGrades")} />}
            {data.recent_grades.map((g) => (
              <div key={g.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 grow">
                  <p className="text-xs font-medium text-navy-900 truncate">{g.subject_name}</p>
                  <p className="text-[10px] text-navy-400">{fmtDate(g.exam_date)}</p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-navy-900 shrink-0">
                  {fmtNumber(g.score, 2)}
                  <span className="text-[10px] text-navy-400 font-normal">{t("gr.outOf", { max: fmtNumber(g.max_score) })}</span>
                </span>
              </div>
            ))}
          </div>
        </Card>

        {/* homework due */}
        <Card>
          <CardHeader title={t("pdash.homeworkDue")} actions={<ClipboardList className="size-4 text-navy-300" />} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.homework_due.length === 0 && <EmptyState title={t("pdash.noHomework")} />}
            {data.homework_due.map((h) => (
              <div key={h.id} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 grow">
                  <p className="text-xs font-medium text-navy-900 truncate">{h.title}</p>
                  <p className="text-[10px] text-navy-400 truncate">{h.subject_name}</p>
                </div>
                <span className="text-[10px] text-navy-500 shrink-0">{fmtDate(h.due_date)}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* fees + recent payments */}
        <Card>
          <CardHeader title={t("pdash.outstandingFees")} actions={<Link href="/parent/finance" className="text-[11px] text-teal-700 hover:underline">{t("common.viewAll")}</Link>} />
          <div className="p-4">
            <div className="flex items-center gap-3">
              <span className="size-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Wallet className="size-5" />
              </span>
              <p className={`text-xl font-semibold tabular-nums ${data.finance.outstanding > 0 ? "text-amber-600" : "text-emerald-600"}`}>
                {fmtMoney(data.finance.outstanding)}
              </p>
            </div>
            <div className="mt-3 divide-y divide-[var(--color-line)]">
              {data.finance.payments.length === 0 && <p className="text-xs text-navy-400 py-2">{t("pdash.noPayments")}</p>}
              {data.finance.payments.map((pay) => (
                <div key={pay.id} className="flex items-center gap-3 py-2">
                  <span className="font-mono text-[10px] text-navy-400 shrink-0">{pay.receipt_no}</span>
                  <span className="text-[10px] text-navy-400 shrink-0">{fmtDate(pay.payment_date)}</span>
                  <span className="text-xs font-medium text-navy-900 tabular-nums ms-auto">{fmtMoney(pay.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* announcements feed */}
        <Card>
          <CardHeader title={t("pdash.announcements")} actions={<Link href="/parent/announcements" className="text-[11px] text-teal-700 hover:underline">{t("common.viewAll")}</Link>} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.announcements.length === 0 && <EmptyState title={t("pdash.noAnnouncements")} />}
            {data.announcements.map((a) => (
              <Link key={a.id} href="/parent/announcements" className="flex items-start gap-3 px-4 py-2.5 hover:bg-navy-50/60">
                {a.priority === "urgent" ? <Badge tone="red">{t("ann.urgent")}</Badge> : <Megaphone className="size-3.5 text-navy-300 mt-0.5 shrink-0" />}
                <div className="min-w-0 grow">
                  <p className="text-xs font-medium text-navy-900 truncate">{a.title}</p>
                  <p className="text-[10px] text-navy-400 truncate">
                    {a.author_name ? t("ann.publishedBy", { author: a.author_name }) + " · " : ""}{fmtDate(a.publish_date)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </Card>

        {/* teacher observations shared with the parent */}
        <Card>
          <CardHeader title={t("obs.title")} actions={<NotebookPen className="size-4 text-navy-300" />} />
          <div className="divide-y divide-[var(--color-line)] max-h-72 overflow-y-auto">
            {data.observations.length === 0 && <EmptyState title={t("obs.noObservations")} />}
            {data.observations.map((o) => (
              <div key={o.id} className="px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <Badge tone={o.category === "positive" ? "green" : o.category === "concern" ? "red" : "gray"}>
                    {t(`obs.${o.category === "positive" ? "positive" : o.category === "concern" ? "concern" : "neutral"}`)}
                  </Badge>
                  <span className="text-[10px] text-navy-400">{o.subject_name ? `${o.subject_name} · ` : ""}{fmtDate(o.date)}</span>
                </div>
                <p className="mt-1 text-xs text-navy-700 line-clamp-2">{o.note}</p>
                <p className="text-[10px] text-navy-400">{t("obs.by", { teacher: o.teacher_name })}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
