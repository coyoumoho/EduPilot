"use client";

import { AlertTriangle, CheckCircle2, Info, WifiOff } from "lucide-react";
import { useApp } from "@/components/providers/app-provider";
import { useLang } from "@/components/providers/lang-provider";

export function Toaster() {
  const { toasts, dismissToast } = useApp();
  const { t } = useLang();
  return (
    <div className="fixed z-[60] bottom-4 inset-x-4 sm:inset-x-auto sm:end-6 sm:bottom-6 flex flex-col gap-2 items-center sm:items-end pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto animate-slideup flex items-start gap-3 max-w-sm w-full sm:w-auto rounded-xl px-4 py-3 text-sm shadow-[var(--shadow-float)] bg-navy-950 text-white"
        >
          {toast.kind === "success" && <CheckCircle2 className="size-4 text-teal-300 shrink-0 mt-0.5" />}
          {toast.kind === "error" && <AlertTriangle className="size-4 text-rose-300 shrink-0 mt-0.5" />}
          {toast.kind === "info" && <Info className="size-4 text-sky-300 shrink-0 mt-0.5" />}
          {toast.kind === "offline" && <WifiOff className="size-4 text-amber-300 shrink-0 mt-0.5" />}
          <span className="grow">{toast.text}</span>
          <button onClick={() => dismissToast(toast.id)} className="shrink-0 opacity-60 hover:opacity-100" aria-label={t("common.close")}>
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
