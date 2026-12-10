"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarCheck2, ClipboardCheck, GraduationCap, ListTodo, NotebookPen, Timer, Users, UserCheck,
} from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, StatCard, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";

interface DashSession {
  id: number;
  start_time: string;
  end_time: string;
  room: string | null;
  subject_id: number;
  subject_ar: string;
  subject_en: string;
  subject_fr: string;
  class_id: number;
  class_name: string;
}

interface TeacherDashboard {
  today: string;
  teacher_name: string;
  sessions: DashSession[];
  nextLesson: DashSession | null;
  classes: { id: number; name: string; level_name: string; room: string | null; students: number }[];
  pendingAttendance: { class_id: number; class_name: string }[];
  recentHomework: { id: number; title: string; due_date: string; status: string; class_name: string; subject_ar: string; subject_en: string; subject_fr: string }[];
  weeklyHours: number;
  pendingGrades: { term: { id: number; name: string } | null; subjects: { class_id: number; class_name: string; subject_id: number; subject_ar: string; subject_en: string; subject_fr: string }[]; count: number };
}

const QUICK_ACTIONS = [
  { href: "/teacher/attendance", label: "att.take", icon: ClipboardCheck },
  { href: "/teacher/grades", label: "gr.enter", icon: GraduationCap },
  { href: "/teacher/homework", label: "hw.title", icon: NotebookPen },
  { href: "/teacher/observations", label: "obs.title", icon: Users },
];

export default function TeacherDashboardPage() {
  const { t, lang, fmtDate, fmtNumber } = useLang();
  const router = useRouter();
  const [data, setData] = useState<TeacherDashboard | null>(null);

  useEffect(() => {
    apiGet<TeacherDashboard>("/api/dashboard/teacher").then((d) => setData(d));
  }, []);

  const subjectName = (s: { subject_ar: string; subject_en: string; subject_fr: string }) =>
    lang === "ar" ? s.subject_ar : lang === "fr" ? s.subject_fr : s.subject_en;

  if (!data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <div className="grid lg:grid-cols-2 gap-4">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  const quickActions = (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {QUICK_ACTIONS.map((a) => (
        <button
          key={a.href}
          onClick={() => router.push(a.href)}
          className="group flex flex-col items-start gap-2 p-4 rounded-2xl border border-[var(--color-line)] bg-white shadow-[var(--shadow-card)] hover:border-teal-300 hover:shadow-[var(--shadow-float)] transition-all text-start"
        >
          <span className="size-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center">
            <a.icon className="size-5" />
          </span>
          <span className="text-xs font-medium text-navy-800">{t(a.label)}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="animate-slideup space-y-5">
      <PageHeader title={t("auth.welcome", { name: data.teacher_name })} subtitle={fmtDate(data.today, "weekday")} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label={t("tdash.weeklyHours")} value={`${fmtNumber(data.weeklyHours, 1)} ${t("tt.hours")}`} icon={<Timer className="size-5" />} tone="teal" />
        <StatCard label={t("tdash.assignedClasses")} value={fmtNumber(data.classes.length)} icon={<Users className="size-5" />} />
        <StatCard
          label={t("att.notTaken")}
          value={fmtNumber(data.pendingAttendance.length)}
          icon={<UserCheck className="size-5" />}
          tone={data.pendingAttendance.length ? "amber" : "green"}
        />
        <StatCard label={t("tdash.pendingGrades")} value={fmtNumber(data.pendingGrades.count)} icon={<ListTodo className="size-5" />} tone="navy" />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        {/* today's classes */}
        <Card>
          <CardHeader
            title={t("tdash.todayClasses")}
            subtitle={data.nextLesson ? `${t("tdash.nextLesson")}: ${data.nextLesson.start_time} — ${subjectName(data.nextLesson)} · ${data.nextLesson.class_name}` : undefined}
          />
          <div className="max-h-96 overflow-y-auto divide-y divide-[var(--color-line)]">
            {data.sessions.length === 0 && <EmptyState icon={<CalendarCheck2 className="size-6" />} title={t("tdash.noClasses")} />}
            {data.sessions.map((s) => (
              <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                <div className="text-xs tabular-nums text-navy-500 shrink-0 w-24" dir="ltr">
                  <span className="font-semibold text-navy-800">{s.start_time}</span>–{s.end_time}
                </div>
                <div className="min-w-0 grow">
                  <p className="text-xs font-medium text-navy-900 truncate">{subjectName(s)}</p>
                  <p className="text-[11px] text-navy-400 truncate">{s.class_name}{s.room ? ` · ${t("tt.room")} ${s.room}` : ""}</p>
                </div>
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => router.push(`/teacher/attendance?class_id=${s.class_id}&session_id=${s.id}`)}>
                  <ClipboardCheck className="size-3.5" /> {t("att.take")}
                </Button>
              </div>
            ))}
          </div>
        </Card>

        {/* pending tasks */}
        <Card>
          <CardHeader title={t("dash.pendingTasks")} />
          <div className="max-h-96 overflow-y-auto divide-y divide-[var(--color-line)]">
            {data.pendingAttendance.length > 0 && (
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-navy-700">{t("tdash.attendanceReminder", { n: data.pendingAttendance.length })}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {data.pendingAttendance.map((c) => (
                    <button
                      key={c.class_id}
                      onClick={() => router.push(`/teacher/attendance?class_id=${c.class_id}`)}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 text-amber-700 px-2.5 py-0.5 text-xs font-medium hover:bg-amber-100"
                    >
                      {c.class_name} →
                    </button>
                  ))}
                </div>
              </div>
            )}
            {data.pendingGrades.count > 0 && (
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-navy-700">{t("tdash.pendingGrades")} — {data.pendingGrades.term?.name ?? ""}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {data.pendingGrades.subjects.slice(0, 8).map((g) => (
                    <button
                      key={`${g.class_id}-${g.subject_id}`}
                      onClick={() => router.push(`/teacher/grades?class_id=${g.class_id}&subject_id=${g.subject_id}`)}
                      className="inline-flex items-center gap-1 rounded-full border border-navy-200 bg-navy-50 text-navy-700 px-2.5 py-0.5 text-xs font-medium hover:bg-navy-100"
                    >
                      {g.class_name} · {lang === "ar" ? g.subject_ar : lang === "fr" ? g.subject_fr : g.subject_en} →
                    </button>
                  ))}
                </div>
              </div>
            )}
            {data.recentHomework.length > 0 && (
              <div className="px-4 py-3">
                <p className="text-xs font-medium text-navy-700">{t("tdash.recentHomework")}</p>
                <div className="mt-2 space-y-1.5">
                  {data.recentHomework.map((h) => (
                    <button key={h.id} onClick={() => router.push("/teacher/homework")} className="flex items-center gap-2 w-full text-start hover:bg-navy-50/60 rounded-lg px-1 py-1">
                      <Badge tone={h.status === "active" ? "teal" : "gray"}>{t(h.status === "active" ? "common.active" : "hw.archived")}</Badge>
                      <span className="text-xs text-navy-700 truncate grow">{h.title}</span>
                      <span className="text-[10px] text-navy-400 shrink-0">{h.class_name} · {fmtDate(h.due_date)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {data.pendingAttendance.length === 0 && data.pendingGrades.count === 0 && data.recentHomework.length === 0 && (
              <EmptyState icon={<ListTodo className="size-6" />} title={t("dash.noTasks")} />
            )}
          </div>
        </Card>
      </div>

      {/* quick actions */}
      <Card>
        <CardHeader title={t("tdash.quickActions")} />
        <div className="p-4">{quickActions}</div>
      </Card>
    </div>
  );
}
