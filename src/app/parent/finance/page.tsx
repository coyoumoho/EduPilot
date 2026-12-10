"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Printer, Wallet } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { PageHeader, StatCard, Skeleton } from "@/components/ui/stat";
import { Button } from "@/components/ui/button";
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

interface InvoiceRow {
  id: number;
  invoice_no: string;
  period: string | null;
  status: string;
  due_date: string | null;
  total: number;
  paid: number;
}

interface PaymentRow {
  id: number;
  receipt_no: string;
  amount: number;
  method: string;
  payment_date: string;
  reference: string | null;
}

interface ChildFinance {
  student: { full_name: string; student_no: string; class_name: string | null };
  finance: { invoices: InvoiceRow[]; payments: PaymentRow[]; balance: number };
}

const METHOD_KEY: Record<string, string> = {
  cash: "pay.cash", cheque: "pay.cheque", transfer: "pay.transfer", card: "pay.card", other: "pay.otherMethod",
};

const STATUS_TONE: Record<string, Tone> = { unpaid: "red", partial: "amber", paid: "green", void: "gray", draft: "gray" };
const STATUS_KEY: Record<string, string> = { unpaid: "inv.unpaid", partial: "inv.partial", paid: "inv.paid", void: "inv.void", draft: "inv.draft" };

export default function ParentFinancePage() {
  const { t, fmtDate, fmtMoney } = useLang();
  const childId = useSelectedChild();
  const [data, setData] = useState<ChildFinance | null>(null);

  useEffect(() => {
    if (childId === null) return;
    setData(null);
    apiGet<ChildFinance>(`/api/parent/child/${childId}`).then((d) => d && setData(d));
  }, [childId]);

  const invoiceColumns = useMemo<Column<InvoiceRow>[]>(
    () => [
      { key: "invoice_no", header: t("inv.invoiceNo"), render: (r) => <span className="font-mono text-xs text-navy-600">{r.invoice_no}</span>, sortValue: (r) => r.invoice_no },
      { key: "period", header: t("inv.period"), render: (r) => <span className="text-xs">{r.period ?? "—"}</span>, sortValue: (r) => r.period ?? "" },
      { key: "total", header: t("inv.total"), render: (r) => <span className="text-xs tabular-nums">{fmtMoney(r.total)}</span>, sortValue: (r) => r.total },
      { key: "paid", header: t("inv.paidAmount"), render: (r) => <span className="text-xs tabular-nums text-emerald-700">{fmtMoney(r.paid)}</span>, sortValue: (r) => r.paid },
      {
        key: "remaining", header: t("inv.remaining"),
        render: (r) => <span className={`text-xs tabular-nums font-medium ${r.total - r.paid > 0 ? "text-amber-600" : "text-navy-400"}`}>{fmtMoney(r.total - r.paid)}</span>,
        sortValue: (r) => r.total - r.paid,
      },
      {
        key: "status", header: t("inv.status"),
        render: (r) => <Badge tone={STATUS_TONE[r.status] ?? "gray"}>{t(STATUS_KEY[r.status] ?? "") || r.status}</Badge>,
        sortValue: (r) => r.status,
      },
    ],
    [t, fmtMoney]
  );

  const paymentColumns = useMemo<Column<PaymentRow>[]>(
    () => [
      { key: "receipt_no", header: t("pay.receiptNo"), render: (r) => <span className="font-mono text-xs text-navy-600">{r.receipt_no}</span>, sortValue: (r) => r.receipt_no },
      { key: "date", header: t("pay.paymentDate"), render: (r) => <span className="text-xs">{fmtDate(r.payment_date)}</span>, sortValue: (r) => r.payment_date },
      { key: "method", header: t("pay.method"), render: (r) => <Badge tone="navy">{t(METHOD_KEY[r.method] ?? "pay.otherMethod")}</Badge> },
      { key: "amount", header: t("common.amount"), render: (r) => <span className="text-xs tabular-nums font-medium">{fmtMoney(r.amount)}</span>, sortValue: (r) => r.amount },
    ],
    [t, fmtDate, fmtMoney]
  );

  if (childId === null || !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-20" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const balance = data.finance.balance;

  return (
    <div className="animate-slideup">
      <PageHeader
        title={t("nav.finance")}
        subtitle={`${data.student.full_name} · ${t("fin.statement")}`}
        actions={
          <Button variant="outline" size="md" onClick={() => window.open(`/print/statement/${childId}`, "_blank")}>
            <Printer className="size-4" /> {t("fin.printStatement")}
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
        <StatCard
          label={t("fin.outstanding")}
          value={fmtMoney(balance)}
          icon={<Wallet className="size-5" />}
          tone={balance > 0 ? "amber" : "green"}
        />
        <StatCard label={t("inv.title")} value={String(data.finance.invoices.length)} />
        <StatCard label={t("pay.title")} value={String(data.finance.payments.length)} />
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader title={t("inv.title")} subtitle={t("inv.neverDeleteNote")} />
          <DataTable
            rows={data.finance.invoices}
            columns={invoiceColumns}
            emptyMessage={t("inv.noInvoices")}
            pageSize={10}
          />
        </Card>

        <Card>
          <CardHeader title={t("pay.title")} />
          <DataTable
            rows={data.finance.payments}
            columns={paymentColumns}
            emptyMessage={t("pay.noPayments")}
            pageSize={10}
          />
        </Card>
      </div>
    </div>
  );
}
