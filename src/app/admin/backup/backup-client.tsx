"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DownloadCloud, FileUp, ShieldAlert, Info } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { PageHeader } from "@/components/ui/stat";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { apiFetch } from "@/lib/offline";

interface BackupFile {
  version: number;
  exported_at?: string;
  tables: Record<string, Record<string, unknown>[]>;
}

export default function BackupClient() {
  const { t, fmtDate } = useLang();
  const { toast } = useApp();
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<BackupFile | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [lastResult, setLastResult] = useState<Record<string, number> | null>(null);

  function onFile(file: File) {
    const reader = new FileReader();
    reader.onerror = () => toast("error", t("backup.invalidFile"));
    reader.onload = () => {
      try {
        const payload = JSON.parse(String(reader.result)) as BackupFile;
        if (payload.version !== 1 || !payload.tables || !Array.isArray(payload.tables.users)) {
          throw new Error("invalid");
        }
        setLastResult(null);
        setPending(payload);
      } catch {
        toast("error", t("backup.invalidFile"));
      }
    };
    reader.readAsText(file);
  }

  async function restore() {
    if (!pending) return;
    setRestoring(true);
    try {
      const data = await apiFetch<{ restored: boolean; counts: Record<string, number> }>("/api/backup", {
        method: "POST",
        body: { payload: pending },
      });
      setLastResult(data.counts ?? null);
      toast("success", t("backup.restored"));
      router.refresh();
    } catch (err) {
      const e = err as { code?: string; message?: string };
      toast("error", e.code === "backup.invalidFile" ? t("backup.invalidFile") : e.message || t("common.error"));
    } finally {
      setRestoring(false);
      setPending(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const tableCount = pending ? Object.keys(pending.tables).length : 0;
  const rowsCount = pending
    ? Object.values(pending.tables).reduce((acc, rows) => acc + (Array.isArray(rows) ? rows.length : 0), 0)
    : 0;

  return (
    <div className="space-y-4">
      <PageHeader title={t("backup.title")} subtitle={t("app.name")} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* export */}
        <Card>
          <CardHeader
            title={t("backup.export")}
            subtitle={t("backup.exportHint")}
            actions={<DownloadCloud className="size-4 text-navy-400" />}
          />
          <CardBody className="space-y-3">
            <Button size="md" onClick={() => window.open("/api/backup?action=export", "_blank")}>
              <DownloadCloud className="size-3.5" /> {t("backup.export")}
            </Button>
            <p className="text-[11px] text-navy-400 flex items-start gap-1.5">
              <ShieldAlert className="size-3.5 shrink-0 mt-0.5 text-amber-500" />
              {t("backup.containsHashes")}
            </p>
          </CardBody>
        </Card>

        {/* import */}
        <Card>
          <CardHeader
            title={t("backup.import")}
            subtitle={t("backup.importWarning")}
            actions={<FileUp className="size-4 text-navy-400" />}
          />
          <CardBody className="space-y-3">
            <label className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg border border-navy-200 bg-white text-xs text-navy-700 hover:bg-navy-50 cursor-pointer w-fit">
              <FileUp className="size-3.5" /> {t("backup.chooseFile")}
              <input
                ref={fileInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }}
              />
            </label>

            {pending && (
              <div className="border border-[var(--color-line)] rounded-lg px-3 py-2.5 space-y-1.5">
                <div className="flex items-center gap-2">
                  <Badge tone="teal">{tableCount}</Badge>
                  <Badge tone="navy">{rowsCount}</Badge>
                </div>
                <p className="text-[11px] text-navy-400">
                  {t("common.generatedAt", { date: fmtDate(pending.exported_at ?? null) })}
                </p>
              </div>
            )}

            {lastResult && (
              <div className="border border-emerald-200 bg-emerald-50 rounded-lg px-3 py-2.5">
                <p className="text-[11px] text-emerald-700 font-medium">{t("backup.restored")}</p>
                <code className="text-[10px] text-emerald-800 font-mono block mt-1 max-h-32 overflow-y-auto">
                  {Object.entries(lastResult).map(([tbl, n]) => `${tbl}: ${n}`).join(" · ")}
                </code>
              </div>
            )}

            <p className="text-[11px] text-navy-400 flex items-start gap-1.5">
              <Info className="size-3.5 shrink-0 mt-0.5" />
              {t("backup.importWarning")}
            </p>
          </CardBody>
        </Card>
      </div>

      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirm={restore}
        loading={restoring}
        title={t("common.confirmTitle")}
        message={t("backup.restoreConfirm")}
        confirmLabel={t("backup.restoreNow")}
        cancelLabel={t("common.cancel")}
      />
    </div>
  );
}
