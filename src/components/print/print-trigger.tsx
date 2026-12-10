"use client";

import { Printer } from "lucide-react";

/** Floating print button (hidden when printing). */
export function PrintTrigger({ label }: { label: string }) {
  return (
    <div className="no-print mb-4 flex justify-end">
      <button
        onClick={() => window.print()}
        className="inline-flex items-center gap-2 rounded-lg bg-[#12263d] px-4 py-2 text-xs font-medium text-white hover:bg-[#1b3752]"
      >
        <Printer className="size-3.5" /> {label}
      </button>
    </div>
  );
}
