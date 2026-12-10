"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, Users, DoorOpen } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, Skeleton, StatCard, EmptyState } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";

interface ClassCard {
  id: number;
  name: string;
  level_name: string;
  room: string | null;
  students: number;
}

export default function TeacherClassesPage() {
  const { t, fmtNumber } = useLang();
  const router = useRouter();
  const [classes, setClasses] = useState<ClassCard[] | null>(null);

  useEffect(() => {
    apiGet<{ classes: ClassCard[] }>("/api/dashboard/teacher").then((d) => setClasses(d?.classes ?? []));
  }, []);

  if (classes === null) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
      </div>
    );
  }

  const totalStudents = classes.reduce((a, c) => a + c.students, 0);

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader title={t("tdash.assignedClasses")} subtitle={t("students.count", { n: totalStudents })} />

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        <StatCard label={t("tdash.assignedClasses")} value={fmtNumber(classes.length)} icon={<DoorOpen className="size-5" />} />
        <StatCard label={t("students.title")} value={fmtNumber(totalStudents)} icon={<Users className="size-5" />} tone="teal" />
      </div>

      {classes.length === 0 ? (
        <Card>
          <EmptyState icon={<Users className="size-6" />} title={t("common.noData")} />
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {classes.map((c) => (
            <Card key={c.id} className="p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-navy-900 truncate">{c.name}</p>
                  <p className="text-[11px] text-navy-400 truncate">{c.level_name}{c.room ? ` · ${t("tt.room")} ${c.room}` : ""}</p>
                </div>
                <Badge tone="teal">{t("students.count", { n: c.students })}</Badge>
              </div>
              <div className="flex items-center gap-2 mt-auto">
                <Button size="sm" className="grow" onClick={() => router.push(`/teacher/attendance?class_id=${c.id}`)}>
                  <ClipboardCheck className="size-3.5" /> {t("att.take")}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
