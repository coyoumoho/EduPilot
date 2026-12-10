"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown, Inbox } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  className?: string;
  width?: string;
}

export function DataTable<T extends { id: number | string }>({
  rows,
  columns,
  loading = false,
  emptyMessage,
  pageSize = 10,
  toolbar,
  onRowClick,
  skeletonRows = 6,
}: {
  rows: T[];
  columns: Column<T>[];
  loading?: boolean;
  emptyMessage?: string;
  pageSize?: number;
  toolbar?: ReactNode;
  onRowClick?: (row: T) => void;
  skeletonRows?: number;
}) {
  const { t } = useLang();
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [page, setPage] = useState(1);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const va = col.sortValue!(a);
      const vb = col.sortValue!(b);
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir;
    });
  }, [rows, sort, columns]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages);
  const paged = sorted.slice((current - 1) * pageSize, current * pageSize);

  if (loading) {
    return (
      <div className="p-4 space-y-2">
        {Array.from({ length: skeletonRows }).map((_, i) => (
          <div key={i} className="skeleton h-10" />
        ))}
      </div>
    );
  }

  return (
    <div>
      {toolbar && <div className="px-4 py-3 border-b border-[var(--color-line)] flex flex-wrap items-center gap-2">{toolbar}</div>}
      {paged.length === 0 ? (
        <div className="py-14 text-center">
          <Inbox className="mx-auto size-8 text-navy-200" />
          <p className="mt-2 text-sm text-navy-400">{emptyMessage ?? t("common.noData")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--color-line)] text-navy-500 text-xs">
                {columns.map((col) => (
                  <th key={col.key} className={`px-4 py-2.5 text-start font-medium ${col.width ?? ""}`}>
                    {col.sortValue ? (
                      <button
                        className="inline-flex items-center gap-1 hover:text-navy-800"
                        onClick={() =>
                          setSort((s) =>
                            s?.key === col.key ? { key: col.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: col.key, dir: "asc" }
                          )
                        }
                      >
                        {col.header}
                        {sort?.key === col.key ? (
                          sort.dir === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />
                        ) : (
                          <ChevronsUpDown className="size-3 opacity-40" />
                        )}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {paged.map((row) => (
                <tr
                  key={row.id}
                  className={`border-b border-[var(--color-line)] last:border-0 hover:bg-navy-50/60 ${onRowClick ? "cursor-pointer" : ""}`}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  {columns.map((col) => (
                    <td key={col.key} className={`px-4 py-3 ${col.className ?? ""}`}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between px-4 py-3 border-t border-[var(--color-line)] text-xs text-navy-500">
          <span>{t("common.showing", { from: (current - 1) * pageSize + 1, to: Math.min(current * pageSize, sorted.length), total: sorted.length })}</span>
          <div className="flex items-center gap-1">
            <button
              className="px-2.5 py-1 rounded-md border border-navy-200 disabled:opacity-40 hover:bg-navy-50"
              disabled={current <= 1}
              onClick={() => setPage(current - 1)}
            >
              ‹
            </button>
            <span className="px-2">{t("common.page")} {current}/{pages}</span>
            <button
              className="px-2.5 py-1 rounded-md border border-navy-200 disabled:opacity-40 hover:bg-navy-50"
              disabled={current >= pages}
              onClick={() => setPage(current + 1)}
            >
              ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
