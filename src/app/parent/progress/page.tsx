"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Printer } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";
import { StudentProgressDetail } from "@/components/progress/progress-view";

/** Selected child: ?child= param first, then ChildSwitcher's localStorage. */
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

interface Progress {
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

/** Parent view of their child's progress — data scope enforced server-side. */
export default function ParentProgressPage() {
  const { t, lang } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<Progress | null>(null);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    void apiGet<Progress>(`/api/progress/student?student_id=${childId}`).then((d) => d && setData(d));
  }, [childId]);

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("prog.studentProgress")}
        subtitle={`${data.student.first_name} ${data.student.last_name} · ${data.student.class_name ?? ""}`}
        actions={
          <Button size="sm" variant="outline" onClick={() => window.open(`/print/progress/${data.student.id}`, "_blank")}>
            <Printer className="size-3.5" /> {t("prog.printReport")}
          </Button>
        }
      />
      <StudentProgressDetail data={data} lang={lang} />
    </div>
  );
}
