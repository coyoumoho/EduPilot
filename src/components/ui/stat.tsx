"use client";

import type { ReactNode } from "react";
import { useLang } from "@/components/providers/lang-provider";

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone = "navy",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: "navy" | "teal" | "green" | "red" | "amber";
}) {
  const tones = {
    navy: "bg-navy-50 text-navy-700",
    teal: "bg-teal-50 text-teal-700",
    green: "bg-emerald-50 text-emerald-700",
    red: "bg-rose-50 text-rose-600",
    amber: "bg-amber-50 text-amber-600",
  } as const;
  return (
    <div className="bg-white rounded-2xl border border-[var(--color-line)] shadow-[var(--shadow-card)] p-4 flex items-center gap-4">
      {icon && <div className={`size-11 rounded-xl flex items-center justify-center shrink-0 ${tones[tone]}`}>{icon}</div>}
      <div className="min-w-0">
        <p className="text-xs text-navy-400 truncate">{label}</p>
        <p className="text-xl font-semibold text-navy-900 tabular-nums">{value}</p>
        {sub && <p className="text-[11px] text-navy-400 truncate">{sub}</p>}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, action }: { icon?: ReactNode; title?: string; action?: ReactNode }) {
  const { t } = useLang();
  return (
    <div className="py-12 text-center">
      {icon && <div className="mx-auto size-12 rounded-2xl bg-navy-50 text-navy-300 flex items-center justify-center">{icon}</div>}
      <p className="mt-3 text-sm text-navy-400">{title ?? t("common.noData")}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ className = "h-4" }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div>
        <h1 className="text-lg font-semibold text-navy-900 font-display">{title}</h1>
        {subtitle && <p className="text-xs text-navy-400 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}
