"use client";

import { useCallback, useEffect, useState } from "react";
import { Megaphone } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/offline";

interface AnnouncementRow {
  id: number;
  title: string;
  body: string;
  audience: string;
  class_name: string | null;
  priority: string;
  author_name: string | null;
  publish_date: string;
  expiry_date: string | null;
}

interface AnnouncementsPage {
  rows: AnnouncementRow[];
  total: number;
  page: number;
  pages: number;
}

export default function ParentAnnouncementsPage() {
  const { t, fmtDate } = useLang();
  const [data, setData] = useState<AnnouncementsPage | null>(null);
  const [rows, setRows] = useState<AnnouncementRow[]>([]);
  const [page, setPage] = useState(1);

  const load = useCallback(async (p: number, append: boolean) => {
    const d = await apiGet<AnnouncementsPage>(`/api/announcements?page=${p}&limit=10`);
    if (!d) return;
    setRows((prev) => (append ? [...prev, ...(d.rows ?? [])] : d.rows ?? []));
    setData(d);
  }, []);

  useEffect(() => {
    void load(1, false);
  }, [load]);

  if (!data && rows.length === 0) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
      </div>
    );
  }

  const loaded = data !== null;
  const more = loaded ? page < (data?.pages ?? 1) : false;

  return (
    <div className="animate-slideup">
      <PageHeader title={t("ann.title")} />

      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Megaphone className="size-6" />} title={t("ann.noAnnouncements")} />
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((a) => (
            <Card key={a.id}>
              <div className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-navy-900">{a.title}</h3>
                    <p className="mt-0.5 text-[11px] text-navy-400 truncate">
                      {a.author_name ? t("ann.publishedBy", { author: a.author_name }) : ""}
                      {a.author_name ? " · " : ""}{fmtDate(a.publish_date)}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {a.priority === "urgent" ? <Badge tone="red">{t("ann.urgent")}</Badge> : <Badge tone="gray">{t("ann.normal")}</Badge>}
                    {a.class_name && <Badge tone="teal">{t("ann.targetClass")}: {a.class_name}</Badge>}
                  </div>
                </div>
                <p className="mt-2.5 text-xs text-navy-600 leading-relaxed whitespace-pre-line line-clamp-6">{a.body}</p>
              </div>
            </Card>
          ))}

          {more && (
            <div className="flex justify-center pt-1">
              <Button
                variant="outline"
                size="md"
                onClick={() => {
                  const next = page + 1;
                  setPage(next);
                  void load(next, true);
                }}
              >
                {t("common.more")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
