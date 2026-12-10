"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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

interface Assessment {
  id: number;
  title: string | null;
  score: number;
  max_score: number;
  coefficient: number;
  category_code: string | null;
  exam_date: string;
}

interface ChildData {
  student: { id: number; full_name: string; student_no: string; class_name: string | null; level_name: string | null };
  grades: {
    subjects: { subject_id: number; subject_name: string; coefficient: number; average: number | null; grades: Assessment[] }[];
    term_average: number | null;
  };
}

/** Module B's report card endpoint — shape is probed loosely; any failure falls
 *  back to the averages computed by /api/parent/child/[id]. */
interface GradesReport {
  term_average?: number | null;
  class_average?: number | null;
  rank?: number | null;
  total?: number | null;
  subjects?: { subject_id?: number; name?: string; average?: number | null }[];
}

function categoryLabel(code: string | null): string {
  switch (code) {
    case "exam": return "gr.exam";
    case "quiz": return "gr.quiz";
    case "homework": return "gr.homeworkCat";
    case "participation": return "gr.participation";
    case "project": return "gr.project";
    default: return "";
  }
}

export default function ParentGradesPage() {
  const { t, fmtDate, fmtNumber } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<ChildData | null>(null);
  const [report, setReport] = useState<GradesReport | null>(null);
  const [terms, setTerms] = useState<{ id: number; name: string; start_date: string; end_date: string }[]>([]);

  useEffect(() => {
    apiGet<{ terms: { id: number; name: string; start_date: string; end_date: string; academic_year_id: number }[]; currentYear: number }>("/api/academics/options")
      .then((d) => d && setTerms(d.terms ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    setReport(null);
    apiGet<ChildData>(`/api/parent/child/${childId}`).then((d) => d && setData(d));
  }, [childId]);

  // optional server-side report (module B) — 501/stub or failure → stay null
  useEffect(() => {
    if (childId === null) return;
    void (async () => {
      const today = new Date().toISOString().slice(0, 10);
      const current = terms.find((x) => x.start_date <= today && x.end_date >= today) ?? terms[terms.length - 1];
      const qs = new URLSearchParams({ student_id: String(childId) });
      if (current) qs.set("term_id", String(current.id));
      const rep = await apiGet<GradesReport>(`/api/grades/report?${qs.toString()}`);
      if (rep && Array.isArray(rep.subjects) && rep.subjects.length > 0 && rep.subjects.every((s) => typeof s.average === "number")) {
        setReport(rep);
      }
    })();
  }, [childId, terms]);

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-48" />)}
        </div>
      </div>
    );
  }

  if (!data.grades.subjects.length) {
    return (
      <Card>
        <CardHeader title={t("nav.grades")} subtitle={data.student.full_name} />
        <EmptyState icon={<GraduationCap className="size-6" />} title={t("gr.noGrades")} />
      </Card>
    );
  }

  const subjects = data.grades.subjects;
  const reportBySubject = new Map<number, number>();
  for (const s of report?.subjects ?? []) {
    if (typeof s.subject_id === "number" && typeof s.average === "number") reportBySubject.set(s.subject_id, s.average);
  }
  const termAverage = report?.term_average ?? data.grades.term_average;
  const classAverage = report?.class_average ?? null;
  const rank = report?.rank ?? null;
  const total = report?.total ?? null;

  return (
    <div className="animate-slideup">
      <PageHeader title={t("nav.grades")} subtitle={`${data.student.full_name} · ${t("pgrades.bySubject")}`} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
        <StatCard label={t("gr.termAvg")} value={fmtNumber(termAverage, 2)} icon={<GraduationCap className="size-5" />} tone="navy" />
        <StatCard label={t("gr.classAvg")} value={classAverage !== null ? fmtNumber(classAverage, 2) : "—"} tone="teal" />
        <StatCard
          label={t("gr.rank")}
          value={rank !== null ? t("gr.rankOf", { rank: fmtNumber(rank), total: fmtNumber(total ?? 0) }) : "—"}
          tone="amber"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {subjects.map((s) => (
          <Card key={s.subject_id}>
            <CardHeader
              title={s.subject_name}
              subtitle={`${t("gr.coefficient")}: ${fmtNumber(s.coefficient)}`}
              actions={
                <Badge tone={(reportBySubject.get(s.subject_id) ?? s.average ?? 0) >= 10 ? "green" : "amber"}>
                  {t("gr.subjectAvg")}: {fmtNumber(reportBySubject.get(s.subject_id) ?? s.average, 2)}
                </Badge>
              }
            />
            <div className="divide-y divide-[var(--color-line)] max-h-80 overflow-y-auto">
              {s.grades.map((g) => (
                <div key={g.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 grow">
                    <p className="text-xs font-medium text-navy-900 truncate">
                      {g.title || (g.category_code ? t(categoryLabel(g.category_code)) : "—")}
                    </p>
                    <p className="text-[10px] text-navy-400">
                      {g.category_code ? t(categoryLabel(g.category_code)) : ""}
                      {g.category_code ? " · " : ""}{fmtDate(g.exam_date)}
                    </p>
                  </div>
                  <span className="text-sm font-semibold tabular-nums text-navy-900 shrink-0">
                    {fmtNumber(g.score, 2)}
                    <span className="text-[10px] text-navy-400 font-normal">
                      {t("gr.outOf", { max: fmtNumber(g.max_score) })}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
