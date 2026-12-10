"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLang } from "@/components/providers/lang-provider";
import { apiFetch } from "@/lib/offline";

export interface ParentChild {
  id: number;
  full_name: string;
  class_name: string | null;
  student_no: string;
}

/**
 * Child switcher for the parent portal. Persists the selected child id in
 * localStorage and rewrites the `child` query param so server pages can read it.
 */
export function ChildSwitcher() {
  const { t, lang } = useLang();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [children, setChildren] = useState<ParentChild[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    apiFetch<{ children: ParentChild[] }>("/api/parent/children")
      .then((d) => {
        setChildren(d.children ?? []);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  const current = params.get("child")
    ? Number(params.get("child"))
    : (() => {
        try {
          return Number(localStorage.getItem("edupilot_child") ?? 0) || null;
        } catch {
          return null;
        }
      })();

  useEffect(() => {
    if (loaded && children.length && !current) {
      const first = children[0].id;
      try {
        localStorage.setItem("edupilot_child", String(first));
      } catch {}
      router.replace(`${pathname}?child=${first}`);
    }
  }, [loaded, children, current, pathname, router]);

  function select(id: number) {
    try {
      localStorage.setItem("edupilot_child", String(id));
    } catch {}
    router.push(`${pathname}?child=${id}`);
    router.refresh();
  }

  if (!loaded || children.length === 0) return null;

  const isRtl = lang === "ar";
  return (
    <div className="flex items-center gap-2 mb-4 overflow-x-auto pb-1">
      {children.map((c) => {
        const active = current === c.id;
        return (
          <button
            key={c.id}
            onClick={() => select(c.id)}
            className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2 transition-colors whitespace-nowrap ${
              active ? "bg-navy-900 text-white border-navy-900" : "bg-white border-[var(--color-line)] text-navy-700 hover:bg-navy-50"
            }`}
          >
            <span className={`size-8 rounded-full flex items-center justify-center text-xs font-semibold ${active ? "bg-teal-500/20 text-teal-200" : "bg-navy-50 text-navy-500"}`}>
              {c.full_name.split(" ").map((w) => w[0]).slice(0, 2).join("")}
            </span>
            <span className="text-start">
              <span className={`block text-xs font-medium ${isRtl ? "text-start" : ""}`}>{c.full_name}</span>
              <span className={`block text-[10px] ${active ? "text-navy-300" : "text-navy-400"}`}>{c.class_name ?? "—"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
