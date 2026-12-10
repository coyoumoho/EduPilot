"use client";

import { useCallback, useEffect, useState } from "react";
import { QrCode, RefreshCw, Ban, Printer, Copy, Check, IdCard, Users } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useAction } from "@/components/providers/app-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/field";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { apiGet, apiFetch } from "@/lib/offline";

/**
 * QR card management (administration) — issue / rotate / revoke credentials,
 * print single cards and whole-class batches. The raw token is displayed
 * exactly once at issue time.
 */

interface QrRow {
  id: number;
  student_no: string;
  first_name: string;
  last_name: string;
  name_ar: string | null;
  photo_url: string | null;
  class_name: string | null;
  qr_status: string | null;
  token_preview: string | null;
  issued_at: string | null;
  revoked_at: string | null;
}

export default function AdminQrPage() {
  const { t, fmtDate } = useLang();
  const action = useAction();

  const [classes, setClasses] = useState<{ id: number; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const [rows, setRows] = useState<QrRow[] | null>(null);
  const [issued, setIssued] = useState<{ studentId: number; name: string; token: string } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<QrRow | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    apiGet<{ classes: { id: number; name: string }[] }>("/api/academics/options").then((d) => {
      if (d) setClasses(d.classes ?? []);
    });
  }, []);

  const load = useCallback(async () => {
    if (!classId) {
      setRows(null);
      return;
    }
    const d = await apiGet<{ rows: QrRow[] }>(`/api/qr?class_id=${classId}`);
    setRows(d?.rows ?? []);
  }, [classId]);

  useEffect(() => {
    void load();
  }, [load]);

  const issue = useCallback(
    async (studentId: number, name: string) => {
      await action(
        async () => {
          const d = await apiFetch<{ token: string; studentId: number }>("/api/qr", {
            method: "POST",
            body: { action: "issue", student_id: studentId },
          });
          setIssued({ studentId, name, token: d.token });
        },
        {}
      );
      void load();
    },
    [action, load]
  );

  const issueMissing = useCallback(async () => {
    if (!rows) return;
    const missing = rows.filter((r) => !r.qr_status);
    for (const m of missing) {
      await action(
        async () => {
          await apiFetch("/api/qr", { method: "POST", body: { action: "issue", student_id: m.id } });
        },
        {}
      );
    }
    setIssued(null);
    void load();
  }, [rows, action, load]);

  const revoke = useCallback(
    async (studentId: number) => {
      await action(
        async () => {
          await apiFetch("/api/qr", { method: "POST", body: { action: "revoke", student_id: studentId } });
        },
        { success: t("qr.revoked") }
      );
      setRevokeTarget(null);
      void load();
    },
    [action, t, load]
  );

  const columns: Column<QrRow>[] = [
    {
      key: "student",
      header: t("msg.student"),
      render: (r) => (
        <div className="min-w-0">
          <p className="text-sm font-medium text-navy-900 truncate">
            {r.first_name} {r.last_name}
          </p>
          <p className="text-[10px] text-navy-400 font-mono">{r.student_no}</p>
        </div>
      ),
    },
    {
      key: "class",
      header: t("msg.class"),
      render: (r) => <span className="text-xs text-navy-500">{r.class_name ?? "—"}</span>,
    },
    {
      key: "status",
      header: t("qr.status"),
      render: (r) => (
        <Badge tone={r.qr_status === "active" ? "green" : r.qr_status === "revoked" ? "red" : "gray"}>
          {t(r.qr_status === "active" ? "qr.active" : r.qr_status === "revoked" ? "qr.revoked" : "qr.noCard")}
        </Badge>
      ),
    },
    {
      key: "token",
      header: t("qr.last4"),
      render: (r) => <span className="text-xs font-mono text-navy-500">{r.token_preview ? `…${r.token_preview}` : "—"}</span>,
    },
    {
      key: "issued",
      header: t("qr.issuedAt"),
      render: (r) => <span className="text-xs text-navy-400">{r.issued_at ? fmtDate(r.issued_at) : "—"}</span>,
    },
    {
      key: "actions",
      header: "",
      render: (r) => (
        <div className="flex items-center gap-1.5 justify-end">
          <Button size="sm" variant="outline" onClick={() => void issue(r.id, `${r.first_name} ${r.last_name}`)}>
            <QrCode className="size-3" /> {r.qr_status === "active" ? t("qr.rotate") : t("qr.issue")}
          </Button>
          {r.qr_status === "active" && (
            <Button size="sm" variant="ghost" onClick={() => setRevokeTarget(r)} title={t("qr.revoke")}>
              <Ban className="size-3 text-rose-500" />
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => window.open(`/print/id-card/${r.id}`, "_blank")} title={t("qr.printCard")}>
            <Printer className="size-3 text-navy-500" />
          </Button>
        </div>
      ),
    },
  ];

  const missing = rows?.filter((r) => !r.qr_status).length ?? 0;

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("qr.title")}
        subtitle={t("qr.subtitle")}
        actions={
          <div className="flex items-center gap-2">
            <Select className="h-8 w-40 text-xs" value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">{t("common.all")}</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            {classId && (
              <Button size="sm" variant="outline" onClick={() => window.open(`/print/id-cards?class_id=${classId}`, "_blank")}>
                <Users className="size-3.5" /> {t("qr.batchPrint")}
              </Button>
            )}
          </div>
        }
      />

      <div className="bg-teal-50/70 border border-teal-200/70 rounded-xl px-4 py-2.5 mb-4 flex items-start gap-2">
        <IdCard className="size-4 text-teal-700 mt-0.5 shrink-0" />
        <p className="text-[11px] text-teal-800">{t("qr.privacyNote")}</p>
      </div>

      {!classId ? (
        <Card>
          <EmptyState icon={<QrCode className="size-6" />} title={t("common.class") + " —"} />
        </Card>
      ) : rows === null ? (
        <Skeleton className="h-48" />
      ) : (
        <>
          {missing > 0 && (
            <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 mb-3">
              <p className="text-xs text-amber-800">{t("qr.missingStudents", { n: missing })}</p>
              <Button size="sm" variant="outline" onClick={() => void issueMissing()}>
                <QrCode className="size-3" /> {t("qr.issueMissing")}
              </Button>
            </div>
          )}
          <Card>
            <CardHeader
              title={`${t("qr.title")} — ${classes.find((c) => String(c.id) === classId)?.name ?? ""}`}
              actions={
                <Button size="sm" variant="outline" onClick={() => void load()}>
                  <RefreshCw className="size-3.5" />
                </Button>
              }
            />
            <DataTable columns={columns} rows={rows} emptyMessage={t("common.noData")} />
          </Card>
        </>
      )}

      {/* ---------- issued token shown once ---------- */}
      <Modal open={!!issued} onClose={() => setIssued(null)} title={t("qr.issue")}>
        {issued && (
          <div className="space-y-4 w-full">
            <p className="text-sm text-navy-700">{issued.name}</p>
            <div className="rounded-xl border-2 border-dashed border-teal-400 bg-teal-50/60 p-4 text-center">
              <p className="text-[10px] text-teal-700 mb-1.5">{t("qr.tokenOnce")}</p>
              <p dir="ltr" className="font-mono text-lg font-bold text-navy-900 tracking-wider">
                {issued.token}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.token);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {}
                }}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? t("qr.copied") : t("qr.copy")}
              </Button>
              <Button onClick={() => window.open(`/print/id-card/${issued.studentId}`, "_blank")}>
                <Printer className="size-3.5" /> {t("qr.printCard")}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ---------- revoke confirm ---------- */}
      <ConfirmDialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        title={t("qr.revoke")}
        message={t("qr.confirmRevoke")}
        confirmLabel={t("qr.revoke")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => revokeTarget && void revoke(revokeTarget.id)}
      />
    </div>
  );
}
