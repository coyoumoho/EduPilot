"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays, RefreshCw } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";

interface TtCell {
  id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  subject: string;
  class_name: string;
  room: string;
}

/** Defensively normalize whatever the timetable API returns (module E). */
function normalizeSessions(raw: unknown, lang: string): TtCell[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { rows?: unknown[]; sessions?: unknown[] }).rows ?? (raw as { sessions?: unknown[] }).sessions ?? [])
      : [];
  const out: TtCell[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const x = r as Record<string, unknown>;
    const id = Number(x.id) || 0;
    const dow = Number(x.day_of_week);
    const start = String(x.start_time ?? "");
    const end = String(x.end_time ?? "");
    if (!id || !start || !Number.isFinite(dow)) continue;
    const subject = String(
      lang === "ar" ? (x.subject_ar ?? x.subject_name ?? x.subject ?? x.name) :
      lang === "fr" ? (x.subject_fr ?? x.subject_name ?? x.subject ?? x.name) :
      (x.subject_en ?? x.subject_name ?? x.subject ?? x.name) ?? ""
    );
    const cls = x.class_name ?? x.class ?? x.className;
    out.push({
      id,
      day_of_week: dow,
      start_time: start,
      end_time: end,
      subject,
      class_name: String(cls ?? ""),
      room: String(x.room ?? ""),
    });
  }
  return out;
}

export default function TeacherTimetablePage() {
  const { t, lang, weekdayNames } = useLang();
  const [cells, setCells] = useState<TtCell[] | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    (async () => {
      setCells(null);
      const me = await apiGet<{ user: { teacher_id: number | null } }>("/api/auth/me");
      const teacherId = me?.user?.teacher_id ?? null;
      const url = teacherId ? `/api/timetable?teacher_id=${teacherId}` : "/api/timetable";
      const d = await apiGet<unknown>(url);
      // the timetable module may be unavailable — graceful empty state
      setCells(d ? normalizeSessions(d, lang) : []);
    })();
  }, [reloadKey, lang]);

  // columns Monday..Saturday (0=Sunday: no school)
  const days = useMemo(() => {
    const names = weekdayNames(true); // [Mon, Tue, Wed, Thu, Fri, Sat, Sun]
    return [1, 2, 3, 4, 5, 6].map((dow, i) => ({ dow, name: names[i] }));
  }, [weekdayNames]);

  const byDay = useMemo(() => {
    const map = new Map<number, TtCell[]>();
    for (const c of cells ?? []) {
      const arr = map.get(c.day_of_week) ?? [];
      arr.push(c);
      map.set(c.day_of_week, arr);
    }
    for (const arr of map.values()) arr.sort((a, b) => a.start_time.localeCompare(b.start_time));
    return map;
  }, [cells]);

  const todayDow = new Date().getUTCDay();

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader
        title={t("tt.title")}
        subtitle={t("tt.weekly")}
        actions={
          <Button variant="outline" size="md" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw className="size-3.5" /> {t("common.retry")}
          </Button>
        }
      />

      <Card>
        {cells === null ? (
          <div className="p-4 grid grid-cols-2 md:grid-cols-6 gap-2">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-40" />)}
          </div>
        ) : cells.length === 0 ? (
          <EmptyState icon={<CalendarDays className="size-6" />} title={t("tt.notAvailable")} action={
            <Button variant="outline" onClick={() => setReloadKey((k) => k + 1)}>{t("common.retry")}</Button>
          } />
        ) : (
          <div className="overflow-x-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 min-w-[760px] md:min-w-0 p-3 gap-2">
              {days.map((d) => (
                <div key={d.dow} className={`rounded-xl border ${d.dow === todayDow ? "border-teal-300 bg-teal-50/40" : "border-[var(--color-line)]"} p-2 min-h-40`}>
                  <p className={`text-[11px] font-semibold mb-2 px-1 ${d.dow === todayDow ? "text-teal-700" : "text-navy-500"}`}>
                    {d.name}
                  </p>
                  <div className="space-y-1.5">
                    {(byDay.get(d.dow) ?? []).map((c) => (
                      <div key={c.id} className="rounded-lg border border-[var(--color-line)] bg-white p-2 shadow-[var(--shadow-card)]">
                        <p className="text-[10px] font-semibold text-navy-800 tabular-nums" dir="ltr">{c.start_time}–{c.end_time}</p>
                        <p className="text-[11px] text-navy-900 font-medium truncate">{c.subject || "—"}</p>
                        <p className="text-[10px] text-navy-400 truncate">{c.class_name}{c.room ? ` · ${c.room}` : ""}</p>
                      </div>
                    ))}
                    {(byDay.get(d.dow) ?? []).length === 0 && <p className="text-[10px] text-navy-300 px-1">{t("tt.noSessions")}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {cells !== null && cells.length > 0 && (
          <div className="flex items-center gap-2 px-4 py-3 border-t border-[var(--color-line)]">
            <Badge tone="teal">{t("common.today")}</Badge>
            <span className="text-[10px] text-navy-400">{days.find((d) => d.dow === todayDow)?.name ?? "—"}</span>
          </div>
        )}
      </Card>
    </div>
  );
}
