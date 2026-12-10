"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCheck, Save, Users } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/field";
import { apiFetch, apiGet } from "@/lib/offline";

type AttStatus = "present" | "absent" | "late" | "excused";
const STATUS_KEYS: { value: AttStatus; label: string; tone: string }[] = [
  { value: "present", label: "att.present", tone: "bg-emerald-600 text-white" },
  { value: "absent", label: "att.absent", tone: "bg-rose-600 text-white" },
  { value: "late", label: "att.late", tone: "bg-amber-500 text-white" },
  { value: "excused", label: "att.excused", tone: "bg-violet-500 text-white" },
];

interface StudentRow {
  id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  attendance_id: number | null;
  att_status: string | null;
  reason: string | null;
  note: string | null;
}

interface AttData {
  class: { id: number; name: string };
  date: string;
  session_id: number | null;
  students: StudentRow[];
  history: { date: string; present: number; absent: number; late: number; excused: number; total: number }[];
}

interface TtSession {
  id: number;
  day_of_week: number;
  start_time: string;
  end_time: string;
  label: string;
}

/** Defensively normalize whatever the timetable API returns (module E). */
function normalizeSessions(raw: unknown, lang: string): TtSession[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? ((raw as { rows?: unknown[]; sessions?: unknown[] }).rows ?? (raw as { sessions?: unknown[] }).sessions ?? [])
      : [];
  const out: TtSession[] = [];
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
    const room = String(x.room ?? "");
    const cls = String(x.class_name ?? x.class ?? x.className ?? "");
    out.push({ id, day_of_week: dow, start_time: start, end_time: end, label: [subject, cls, room].filter(Boolean).join(" · ") });
  }
  return out;
}

function dowOf(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

export default function AttendancePage() {
  const { t, lang, fmtDate } = useLang();
  const runAction = useAction();

  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [sessions, setSessions] = useState<TtSession[]>([]);
  const [sessionId, setSessionId] = useState("");

  const [data, setData] = useState<AttData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [entries, setEntries] = useState<Record<number, { status: AttStatus | ""; reason: string; note: string }>>({});

  // initial ?class_id= / ?session_id= from the dashboard deep link
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const c = p.get("class_id") ?? "";
    const s = p.get("session_id") ?? "";
    if (c) setClassId(c);
    if (s) setSessionId(s);
    apiGet<{ classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => {
      if (d?.classes) {
        setClasses(d.classes);
        if (!c && d.classes.length) setClassId(String(d.classes[0].id));
      }
    });
  }, []);

  // sessions of that class on that date (graceful fallback if the timetable module is unavailable)
  useEffect(() => {
    if (!classId) return;
    setSessions([]);
    apiGet<unknown>(`/api/timetable?class_id=${classId}`).then((d) => {
      const list = normalizeSessions(d, lang).filter((s) => s.day_of_week === dowOf(date));
      setSessions(list);
      if (list.length === 0) setSessionId("");
    });
  }, [classId, date, lang]);

  const load = useCallback(async () => {
    if (!classId || !date) return;
    setLoading(true);
    const qs = new URLSearchParams({ class_id: classId, date });
    if (sessionId) qs.set("session_id", sessionId);
    const d = await apiGet<AttData>(`/api/attendance?${qs.toString()}`);
    setData(d);
    if (d) {
      const next: Record<number, { status: AttStatus | ""; reason: string; note: string }> = {};
      for (const s of d.students) {
        next[s.id] = { status: (s.att_status as AttStatus) ?? "", reason: s.reason ?? "", note: s.note ?? "" };
      }
      setEntries(next);
    }
    setLoading(false);
  }, [classId, date, sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, late: 0, excused: 0, unset: 0 };
    for (const v of Object.values(entries)) {
      if (v.status && v.status in c) c[v.status as keyof typeof c]++;
      else c.unset++;
    }
    return c;
  }, [entries]);

  function setStatus(studentId: number, status: AttStatus) {
    setEntries((e) => ({ ...e, [studentId]: { ...(e[studentId] ?? { reason: "", note: "" }), status } }));
  }
  function setField(studentId: number, field: "reason" | "note", value: string) {
    setEntries((e) => ({ ...e, [studentId]: { status: e[studentId]?.status ?? "", reason: e[studentId]?.reason ?? "", note: e[studentId]?.note ?? "", [field]: value } }));
  }
  function markAllPresent() {
    setEntries((e) => {
      const next: typeof e = {};
      for (const [k, v] of Object.entries(e)) next[Number(k)] = { ...v, status: "present" as AttStatus };
      return next;
    });
  }

  async function save() {
    if (!classId || !data) return;
    setSaving(true);
    const payload = {
      class_id: Number(classId),
      date,
      session_id: sessionId ? Number(sessionId) : undefined,
      entries: (data.students ?? []).map((s) => ({
        student_id: s.id,
        status: entries[s.id]?.status || null,
        reason: entries[s.id]?.reason || undefined,
        note: entries[s.id]?.note || undefined,
      })),
    };
    const success = await runAction(() => apiFetch("/api/attendance", { method: "POST", body: payload }), {
      success: t("common.saved"),
    });
    setSaving(false);
    if (success) void load();
  }

  const todayLabel = data ? `${data.class.name} · ${fmtDate(data.date, "weekday")}` : undefined;

  return (
    <div className="animate-slideup space-y-4">
      <PageHeader title={t("att.title")} subtitle={todayLabel} />

      {/* controls */}
      <Card>
        <div className="p-4 flex flex-wrap items-end gap-3">
          <Field label={t("students.class")} className="w-40">
            <Select value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">{t("common.select")}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label={t("common.date")} className="w-40">
            <Input type="date" value={date} dir="ltr" onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={t("att.session")} className="w-52">
            <Select value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
              <option value="">{t("att.wholeDay")}</option>
              {sessions.map((s) => <option key={s.id} value={s.id}>{`${s.start_time}–${s.end_time} ${s.label}`}</option>)}
            </Select>
          </Field>
          <Button variant="outline" onClick={markAllPresent} disabled={!data?.students.length}>
            <CheckCheck className="size-3.5" /> {t("att.markAll")}
          </Button>
          <div className="grow" />
          <Button onClick={save} loading={saving} disabled={!classId || !data?.students.length}>
            <Save className="size-3.5" /> {t("att.record")}
          </Button>
        </div>
      </Card>

      {/* summary */}
      {data && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="green">{t("att.presentCount")}: {counts.present}</Badge>
          <Badge tone="red">{t("att.absentCount")}: {counts.absent}</Badge>
          <Badge tone="amber">{t("att.lateCount")}: {counts.late}</Badge>
          <Badge tone="violet">{t("att.excusedCount")}: {counts.excused}</Badge>
        </div>
      )}

      {!classId ? (
        <Card><EmptyState icon={<Users className="size-6" />} title={t("att.selectClassFirst")} /></Card>
      ) : loading ? (
        <Card>
          <div className="p-4 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16" />)}
          </div>
        </Card>
      ) : !data || data.students.length === 0 ? (
        <Card><EmptyState icon={<Users className="size-6" />} title={t("common.noData")} /></Card>
      ) : (
        <Card>
          <CardHeader
            title={`${data.class.name} · ${fmtDate(data.date, "weekday")}${sessionId ? ` · ${t("att.session")}` : ` · ${t("att.wholeDay")}`}`}
            subtitle={t("sync.pendingNote")}
          />
          <div className="divide-y divide-[var(--color-line)] max-h-[60vh] overflow-y-auto">
            {data.students.map((s) => {
              const e = entries[s.id] ?? { status: "" as const, reason: "", note: "" };
              return (
                <div key={s.id} className="px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="size-8 rounded-full bg-navy-100 text-navy-600 text-[11px] font-semibold flex items-center justify-center shrink-0">
                      {(s.first_name[0] ?? "")}{(s.last_name[0] ?? "")}
                    </span>
                    <div className="min-w-0 grow">
                      <p className="text-xs font-medium text-navy-900 truncate">{s.last_name}, {s.first_name}</p>
                      {s.name_ar && <p dir="rtl" className="text-[10px] text-navy-400 truncate">{s.name_ar}</p>}
                    </div>
                    <div className="inline-flex rounded-lg border border-navy-200 overflow-hidden shrink-0" role="group" aria-label={t("att.title")}>
                      {STATUS_KEYS.map((st) => (
                        <button
                          key={st.value}
                          type="button"
                          onClick={() => setStatus(s.id, st.value)}
                          className={`px-2.5 sm:px-3 h-9 text-[11px] font-medium transition-colors ${
                            e.status === st.value ? st.tone : "bg-white text-navy-500 hover:bg-navy-50"
                          }`}
                        >
                          {t(st.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                  {e.status === "absent" && (
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                      <Input
                        value={e.reason}
                        onChange={(ev) => setField(s.id, "reason", ev.target.value)}
                        placeholder={t("att.reason")}
                        className="sm:w-64 h-9"
                      />
                      <Input
                        value={e.note}
                        onChange={(ev) => setField(s.id, "note", ev.target.value)}
                        placeholder={t("att.note")}
                        className="sm:w-64 h-9"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
