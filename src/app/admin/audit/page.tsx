"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, ScrollText } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Select } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";

interface AuditRow {
  id: number;
  user_id: number | null;
  action: string;
  entity: string | null;
  entity_id: number | null;
  details: string | null;
  ip: string | null;
  created_at: string;
  username: string | null;
  full_name: string | null;
  role: string | null;
}

const ENTITY_OPTIONS = [
  "student", "parent", "teacher", "user", "settings", "backup",
  "payment", "invoice", "expense", "announcement", "assignment",
  "grade", "attendance", "observation", "timetable", "class", "subject", "school",
];

function actionTone(action: string): "green" | "teal" | "amber" | "red" | "gray" | "violet" | "sky" {
  if (action.includes("create")) return "green";
  if (action.includes("update")) return "teal";
  if (action.includes("delete")) return "red";
  if (action.includes("archive")) return "gray";
  if (action.includes("link") || action.includes("assign")) return "sky";
  if (action.includes("restore") || action.includes("reset")) return "violet";
  return "gray";
}

function prettyDetails(raw: string | null): { short: string; full: string } {
  if (!raw) return { short: "", full: "" };
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return { short: raw.slice(0, 70), full: raw };
  }
  const full = JSON.stringify(obj);
  return { short: full.length > 70 ? `${full.slice(0, 70)}…` : full, full };
}

export default function AuditPage() {
  const { t, fmtDate } = useLang();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState("");
  const [entity, setEntity] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    const qs = new URLSearchParams({ page: String(page), page_size: "30" });
    if (action) qs.set("action", action);
    if (entity) qs.set("entity", entity);
    const data = await apiGet<{ rows: AuditRow[]; total: number; pages: number }>(`/api/audit?${qs}`);
    if (data) {
      setRows(data.rows);
      setTotal(data.total);
      setPages(data.pages);
    } else {
      setRows([]);
    }
    setLoading(false);
  }, [action, entity, page]);

  useEffect(() => { void load(); }, [load]);

  const columns: Column<AuditRow>[] = useMemo(
    () => [
      { key: "when", header: t("audit.when"), width: "w-36", render: (r) => (
          <span className="text-xs text-navy-500 tabular-nums whitespace-nowrap">
            {fmtDate(r.created_at)} <span className="text-navy-400">{String(r.created_at).slice(11, 16)}</span>
          </span>
        ), sortValue: (r) => r.created_at },
      { key: "user", header: t("audit.user"), render: (r) => (
          <div className="min-w-0">
            <p className="text-xs font-medium text-navy-900 truncate">{r.full_name ?? r.username ?? t("audit.system")}</p>
            {r.username && r.full_name && <p className="text-[10px] text-navy-400 font-mono truncate">{r.username}</p>}
          </div>
        ), sortValue: (r) => r.full_name ?? r.username ?? "" },
      { key: "action", header: t("audit.action"), render: (r) => (
          <Badge tone={actionTone(r.action)}>{r.action}</Badge>
        ), sortValue: (r) => r.action },
      { key: "entity", header: t("audit.entity"), render: (r) => (
          <span className="text-xs text-navy-600">{r.entity ?? "—"}</span>
        ), sortValue: (r) => r.entity ?? "" },
      { key: "entity_id", header: t("audit.id"), render: (r) => (
          <span className="text-xs text-navy-400 font-mono tabular-nums">{r.entity_id ?? "—"}</span>
        ), sortValue: (r) => r.entity_id ?? 0 },
      { key: "details", header: t("audit.details"), render: (r) => {
          const d = prettyDetails(r.details);
          return d.short ? (
            <code className="text-[10px] text-navy-500 font-mono block max-w-56 truncate" title={d.full}>{d.short}</code>
          ) : <span className="text-xs text-navy-300">—</span>;
        } },
    ],
    [t, fmtDate]
  );

  return (
    <div>
      <PageHeader
        title={t("audit.title")}
        subtitle={t("audit.count", { n: total })}
      />

      <Card>
        <DataTable
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={t("audit.noLogs")}
          pageSize={30}
          toolbar={
            <>
              <div className="relative grow max-w-xs">
                <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-navy-300" />
                <input
                  value={action}
                  onChange={(e) => { setAction(e.target.value); setPage(1); }}
                  placeholder={t("audit.filterAction")}
                  className="w-full h-9 rounded-lg border border-navy-200 ps-9 pe-3 text-xs outline-none focus:border-teal-400"
                />
              </div>
              <Select className="w-40 text-xs h-9" value={entity} onChange={(e) => { setEntity(e.target.value); setPage(1); }}>
                <option value="">{t("common.allItems")}</option>
                {ENTITY_OPTIONS.map((en) => <option key={en} value={en}>{en}</option>)}
              </Select>
              <div className="ms-auto flex items-center gap-1">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>‹</Button>
                <span className="text-xs text-navy-500 px-1">{t("common.page")} {page}/{pages}</span>
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}>›</Button>
              </div>
            </>
          }
        />
      </Card>

      <p className="mt-3 text-[11px] text-navy-400 flex items-center gap-1.5">
        <ScrollText className="size-3" /> {t("audit.details")}: JSON · {t("app.name")}
      </p>
    </div>
  );
}
