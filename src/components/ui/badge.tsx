import type { ReactNode } from "react";

const TONES = {
  navy: "bg-navy-100 text-navy-800",
  teal: "bg-teal-100 text-teal-800",
  green: "bg-emerald-100 text-emerald-800",
  red: "bg-rose-100 text-rose-800",
  amber: "bg-amber-100 text-amber-800",
  gray: "bg-slate-100 text-slate-700",
  violet: "bg-violet-100 text-violet-800",
  sky: "bg-sky-100 text-sky-800",
} as const;

export type Tone = keyof typeof TONES;

export function Badge({ tone = "gray", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}
