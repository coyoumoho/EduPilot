"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarClock, MapPin } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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

interface Session {
  id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string | null;
  subject_name: string;
  teacher_name: string;
}

interface ChildTimetable {
  student: { full_name: string; class_name: string | null };
  timetable: Session[];
}

export default function ParentTimetablePage() {
  const { t, weekdayNames } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<ChildTimetable | null>(null);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    apiGet<ChildTimetable>(`/api/parent/child/${childId}`).then((d) => d && setData(d));
  }, [childId]);

  // schema: 1=Monday..6=Saturday — weekdayNames() returns Monday-first names
  const days = weekdayNames().slice(0, 6);
  const todayDow = new Date().getDay(); // 0=Sunday, 1=Monday...
  const hasData = data && data.timetable.length > 0;

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-52" />)}
        </div>
      </div>
    );
  }

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("tt.weekly")}
        subtitle={data.student.full_name + (data.student.class_name ? ` · ${data.student.class_name}` : "")}
      />

      {!hasData ? (
        <Card>
          <EmptyState icon={<CalendarClock className="size-6" />} title={t("tt.noSessions")} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {days.map((name, i) => {
            const dow = i + 1;
            const sessions = data.timetable.filter((s) => s.day_of_week === dow);
            const isToday = todayDow === dow;
            return (
              <Card key={dow} className={isToday ? "ring-2 ring-teal-400" : ""}>
                <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2 border-b border-[var(--color-line)]">
                  <h3 className="text-sm font-semibold text-navy-900">{name}</h3>
                  {isToday && <Badge tone="teal">{t("common.today")}</Badge>}
                  <Badge tone="gray">{sessions.length}</Badge>
                </div>
                <div className="divide-y divide-[var(--color-line)] max-h-96 overflow-y-auto">
                  {sessions.length === 0 && <p className="px-4 py-6 text-center text-xs text-navy-300">{t("tt.noSessions")}</p>}
                  {sessions.map((s) => (
                    <div key={s.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span dir="ltr" className="text-[11px] font-mono font-medium text-teal-700 bg-teal-50 rounded-lg px-2 py-1 shrink-0">
                        {s.start_time}
                      </span>
                      <div className="min-w-0 grow">
                        <p className="text-xs font-medium text-navy-900 truncate">{s.subject_name}</p>
                        <p className="text-[10px] text-navy-400 truncate">
                          {s.teacher_name}
                          {s.room ? <span className="inline-flex items-center gap-0.5"><MapPin className="size-2.5 inline" /> {s.room}</span> : ""}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
