"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, ArrowLeft, History, X, FileText } from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader, Skeleton, EmptyState } from "@/components/ui/stat";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/offline";

const HISTORY_KEY = "edupilot_search_history";
const MIN_CHARS = 2;

interface Hit {
  id: number;
  title: string;
  sub?: string;
  href?: string;
}

interface SearchData {
  q: string;
  groups: Record<string, Hit[]>;
}

const CATEGORIES: { key: string; labelKey: string }[] = [
  { key: "students", labelKey: "search.catStudents" },
  { key: "parents", labelKey: "search.catParents" },
  { key: "teachers", labelKey: "search.catTeachers" },
  { key: "classes", labelKey: "search.catClasses" },
  { key: "subjects", labelKey: "search.catSubjects" },
  { key: "payments", labelKey: "search.catPayments" },
  { key: "invoices", labelKey: "search.catInvoices" },
  { key: "announcements", labelKey: "search.catAnnouncements" },
];

function readHistory(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

function saveHistory(q: string): void {
  try {
    const next = [q, ...readHistory().filter((x) => x !== q)].slice(0, 8);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {}
}

function SearchPageContent() {
  const { t, dir } = useLang();
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [results, setResults] = useState<SearchData | null>(null);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const historyLoaded = useRef(false);

  useEffect(() => {
    if (historyLoaded.current) return;
    historyLoaded.current = true;
    setHistory(readHistory());
  }, []);

  const runSearch = useCallback(
    async (q: string) => {
      setSearching(true);
      setFailed(false);
      try {
        const data = await apiFetch<SearchData>(`/api/search?q=${encodeURIComponent(q)}`);
        setResults(data);
        saveHistory(q);
        setHistory(readHistory());
        router.replace(`/search?q=${encodeURIComponent(q)}`, { scroll: false });
      } catch {
        setResults(null);
        setFailed(true);
      } finally {
        setSearching(false);
      }
    },
    [router]
  );

  // debounced auto-search while typing
  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_CHARS) {
      setResults(null);
      setFailed(false);
      return;
    }
    const timer = setTimeout(() => void runSearch(q), 350);
    return () => clearTimeout(timer);
  }, [query, runSearch]);

  const trimmed = query.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < MIN_CHARS;
  const visible = CATEGORIES.filter((c) => (results?.groups?.[c.key] ?? []).length > 0);
  const anyHits = visible.length > 0;

  return (
    <div className="min-h-screen bg-[var(--color-surface)]">
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 w-full">
        {/* top bar */}
        <div className="flex items-center gap-3 mb-5">
          <Button variant="outline" size="icon" onClick={() => router.back()} aria-label={t("common.back")}>
            <ArrowLeft className={`size-4 ${dir === "rtl" ? "-scale-x-100" : ""}`} />
          </Button>
          <PageHeader title={t("nav.search")} />
        </div>

        {/* search input */}
        <form
          className="mb-5"
          onSubmit={(e) => {
            e.preventDefault();
            const q = query.trim();
            if (q.length >= MIN_CHARS) void runSearch(q);
          }}
        >
          <div className="relative">
            <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 size-4 text-navy-300" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("search.placeholder")}
              className="w-full h-11 rounded-xl border border-navy-200 bg-white ps-10 pe-10 text-sm text-navy-900 placeholder:text-navy-300 outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute end-3 top-1/2 -translate-y-1/2 p-1 rounded-lg hover:bg-navy-50 text-navy-400"
                aria-label={t("common.clear")}
              >
                <X className="size-4" />
              </button>
            )}
          </div>
        </form>

        {tooShort && (
          <Card>
            <EmptyState icon={<Search className="size-6" />} title={t("search.minChars", { n: MIN_CHARS })} />
          </Card>
        )}

        {searching && (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
          </div>
        )}

        {failed && !searching && (
          <Card>
            <EmptyState title={t("common.error")} action={<Button size="sm" variant="outline" onClick={() => void runSearch(trimmed)}>{t("common.retry")}</Button>} />
          </Card>
        )}

        {!searching && !failed && trimmed.length >= MIN_CHARS && results && !anyHits && (
          <Card>
            <EmptyState title={t("search.noResults", { q: trimmed })} />
          </Card>
        )}

        {!searching && !failed && results && anyHits && (
          <div className="space-y-4">
            <p className="text-xs text-navy-400">{t("search.results", { q: trimmed })}</p>
            {visible.map((c) => {
              const hits = results.groups[c.key];
              return (
                <Card key={c.key}>
                  <CardHeader title={t(c.labelKey)} actions={<Badge tone="gray">{hits.length}</Badge>} />
                  <div className="divide-y divide-[var(--color-line)]">
                    {hits.map((hit) =>
                      hit.href ? (
                        <Link key={`${c.key}-${hit.id}`} href={hit.href} className="flex items-center gap-3 px-4 py-3 hover:bg-navy-50/60">
                          <div className="min-w-0 grow">
                            <p className="text-xs font-medium text-navy-900 truncate">{hit.title}</p>
                            {hit.sub && <p className="text-[11px] text-navy-400 truncate">{hit.sub}</p>}
                          </div>
                          <FileText className="size-3.5 text-navy-200 shrink-0" />
                        </Link>
                      ) : (
                        <div key={`${c.key}-${hit.id}`} className="flex items-center gap-3 px-4 py-3">
                          <div className="min-w-0 grow">
                            <p className="text-xs font-medium text-navy-900 truncate">{hit.title}</p>
                            {hit.sub && <p className="text-[11px] text-navy-400 truncate">{hit.sub}</p>}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {/* history — shown when the query is empty */}
        {!searching && trimmed.length === 0 && history.length > 0 && (
          <Card>
            <CardHeader
              title={t("search.history")}
              actions={
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    try {
                      localStorage.removeItem(HISTORY_KEY);
                    } catch {}
                    setHistory([]);
                  }}
                >
                  {t("search.clearHistory")}
                </Button>
              }
            />
            <div className="p-4 flex flex-wrap gap-2">
              {history.map((h) => (
                <button
                  key={h}
                  onClick={() => setQuery(h)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-navy-200 bg-white ps-3 pe-3 py-1.5 text-xs text-navy-700 hover:bg-navy-50 transition-colors"
                >
                  <History className="size-3 text-navy-300" />
                  <span className="truncate max-w-40">{h}</span>
                </button>
              ))}
            </div>
          </Card>
        )}
      </main>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="p-6 max-w-3xl mx-auto space-y-3"><Skeleton className="h-11" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}>
      <SearchPageContent />
    </Suspense>
  );
}
