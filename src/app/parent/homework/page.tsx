"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarClock, ClipboardList } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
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

interface ChildHomework {
  student: { full_name: string; class_name: string | null };
  homework: {
    id: number;
    title: string;
    description: string | null;
    assigned_date: string;
    due_date: string;
    subject_name: string;
    teacher_name: string;
  }[];
}

function dueState(due: string): { key: string; tone: Tone } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const dueDate = new Date(`${due}T00:00:00`);
  const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) return { key: "hw.overdue", tone: "red" };
  if (diffDays === 0) return { key: "hw.dueToday", tone: "amber" };
  if (diffDays <= 2) return { key: "hw.dueSoon", tone: "amber" };
  return { key: "hw.upcoming", tone: "gray" };
}

export default function ParentHomeworkPage() {
  const { t, fmtDate } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<ChildHomework | null>(null);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    apiGet<ChildHomework>(`/api/parent/child/${childId}`).then((d) => d && setData(d));
  }, [childId]);

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
    );
  }

  const homework = data.homework;

  return (
    <div className="animate-slideup">
      <PageHeader title={t("hw.title")} subtitle={data.student.full_name} />

      {homework.length === 0 ? (
        <Card>
          <CardHeader title={t("hw.title")} />
          <EmptyState icon={<ClipboardList className="size-6" />} title={t("hw.noHomework")} />
        </Card>
      ) : (
        <div className="space-y-3">
          {homework.map((h) => {
            const due = dueState(h.due_date);
            return (
              <Card key={h.id}>
                <div className="p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-navy-900">{h.title}</p>
                      <p className="text-xs text-navy-400 mt-0.5 truncate">
                        {h.subject_name} · {h.teacher_name}
                      </p>
                    </div>
                    <Badge tone={due.tone}>{t(due.key)}</Badge>
                  </div>
                  {h.description && (
                    <p className="mt-2.5 text-xs text-navy-600 leading-relaxed line-clamp-3">{h.description}</p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-navy-400">
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="size-3.5" />
                      {t("hw.assigned")}: {fmtDate(h.assigned_date)}
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-navy-600">
                      {t("hw.due")}: {fmtDate(h.due_date)}
                    </span>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
