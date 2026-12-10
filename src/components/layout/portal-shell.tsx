"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  GraduationCap,
  Globe,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Wifi,
  WifiOff,
  RefreshCw,
  AlertTriangle,
  BadgeCheck,
  FileSpreadsheet,
  LayoutDashboard,
  Users,
  UserRound,
  UserCog,
  School,
  BookOpen,
  CalendarRange,
  CalendarClock,
  ClipboardList,
  ClipboardCheck,
  NotebookPen,
  Megaphone,
  Wallet,
  ReceiptText,
  Landmark,
  Coins,
  FileBarChart2,
  ShieldCheck,
  Settings,
  History,
  DatabaseBackup,
  MessageSquare,
  MessagesSquare,
  QrCode,
  ScanLine,
  ChartPie,
  TrendingUp,
  KeyRound,
} from "lucide-react";
import { useLang } from "@/components/providers/lang-provider";
import { useApp } from "@/components/providers/app-provider";
import { apiFetch } from "@/lib/offline";

export interface NavItem {
  href: string;
  labelKey: string;
  icon: keyof typeof ICONS;
  mobile?: boolean; // shown in mobile bottom nav
}

const ICONS = {
  dashboard: LayoutDashboard,
  students: Users,
  parents: UserRound,
  teachers: UserCog,
  classes: School,
  subjects: BookOpen,
  academics: CalendarRange,
  timetable: CalendarClock,
  attendance: ClipboardCheck,
  homework: ClipboardList,
  grades: NotebookPen,
  announcements: Megaphone,
  finance: Wallet,
  invoices: ReceiptText,
  payments: Coins,
  expenses: Landmark,
  reports: FileBarChart2,
  users: ShieldCheck,
  settings: Settings,
  audit: History,
  backup: DatabaseBackup,
  observations: MessageSquare,
  messages: MessagesSquare,
  qrcode: QrCode,
  scan: ScanLine,
  financeIQ: ChartPie,
  progress: TrendingUp,
  license: BadgeCheck,
  import: FileSpreadsheet,
  school: School,
  security: KeyRound,
} as const;

function NavIcon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  const Icon = ICONS[name];
  return <Icon className={className} />;
}

export function PortalShell({
  children,
  nav,
  user,
  school,
  portalKey,
}: {
  children: ReactNode;
  nav: NavItem[];
  user: { full_name: string; role: string; is_demo: boolean };
  school: { name: string; logo: string; demo_mode: boolean };
  portalKey: "admin" | "teacher" | "parent" | "owner";
}) {
  const { t, lang, setLang } = useLang();
  const { online, conflicts, resolve } = useApp();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenu, setUserMenu] = useState<string | false>(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [notifs, setNotifs] = useState<{ id: number; title: string; body: string; read: number; created_at: string }[]>([]);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(`edupilot_sidebar_${portalKey}`) === "1");
    } catch {}
  }, [portalKey]);

  useEffect(() => {
    setUserMenu(false);
    setDrawerOpen(false);
    setSyncOpen(false);
  }, [pathname]);

  async function loadNotifs() {
    try {
      const data = await apiFetch<{ notifications: typeof notifs; unread: number }>("/api/notifications");
      setNotifs(data.notifications ?? []);
    } catch {}
  }

  useEffect(() => {
    void loadNotifs();
  }, [pathname]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
    router.refresh();
  }

  const unread = notifs.filter((n) => !n.read).length;

  const navList = (
    <nav className="flex flex-col gap-1 px-3 py-4">
      {nav.map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
              active ? "bg-navy-800 text-white font-medium" : "text-navy-200 hover:bg-navy-800/60"
            } ${collapsed ? "justify-center" : ""}`}
            title={t(item.labelKey)}
          >
            <NavIcon name={item.icon} className="size-4 shrink-0 text-teal-300/90" />
            {!collapsed && <span className="truncate">{t(item.labelKey)}</span>}
          </Link>
        );
      })}
    </nav>
  );

  const portalLabel = t(portalKey === "admin" ? "nav.admin" : portalKey === "teacher" ? "nav.teacher" : "nav.parent");

  return (
    <div className="min-h-screen bg-[var(--color-surface)]">
      {/* Sidebar (desktop) */}
      <aside
        className={`hidden lg:flex fixed inset-y-0 start-0 flex-col bg-navy-950 text-white transition-all duration-200 z-40 ${
          collapsed ? "w-16" : "w-60"
        }`}
      >
        <div className={`flex items-center gap-3 h-16 px-4 border-b border-navy-800 ${collapsed ? "justify-center" : ""}`}>
          <div className="size-9 rounded-xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center shrink-0">
            <GraduationCap className="size-5 text-teal-300" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight truncate">{school.name}</p>
              <p className="text-[10px] text-navy-300 truncate">{portalLabel} · EduPilot</p>
            </div>
          )}
        </div>
        <div className="overflow-y-auto grow">{navList}</div>
        <div className="p-3 border-t border-navy-800">
          <button
            onClick={() => {
              const next = !collapsed;
              setCollapsed(next);
              try { localStorage.setItem(`edupilot_sidebar_${portalKey}`, next ? "1" : "0"); } catch {}
            }}
            className="flex items-center gap-2 w-full rounded-lg px-3 py-2 text-xs text-navy-300 hover:bg-navy-800"
          >
            {collapsed ? <PanelLeftOpen className="size-4 mx-auto" /> : <PanelLeftClose className="size-4" />}
            {!collapsed && <span>{t("nav.collapseSidebar")}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-navy-950/60" onClick={() => setDrawerOpen(false)} />
          <aside className="absolute inset-y-0 start-0 w-64 bg-navy-950 text-white flex flex-col animate-pop">
            <div className="flex items-center gap-3 h-16 px-4 border-b border-navy-800">
              <div className="size-9 rounded-xl bg-teal-500/20 border border-teal-500/30 flex items-center justify-center">
                <GraduationCap className="size-5 text-teal-300" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{school.name}</p>
                <p className="text-[10px] text-navy-300">{portalLabel}</p>
              </div>
            </div>
            <div className="overflow-y-auto grow">{navList}</div>
          </aside>
        </div>
      )}

      {/* Main column */}
      <div className={`flex flex-col min-h-screen ${collapsed ? "lg:ms-16" : "lg:ms-60"}`}>
        {/* Topbar */}
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-[var(--color-line)] h-16 flex items-center gap-3 px-4 sm:px-6">
          <button className="lg:hidden p-2 rounded-lg hover:bg-navy-50" onClick={() => setDrawerOpen(true)} aria-label="menu">
            <Menu className="size-5 text-navy-700" />
          </button>

          {/* Global search */}
          <form
            className="hidden sm:flex items-center gap-2 grow max-w-md"
            onSubmit={(e) => {
              e.preventDefault();
              const q = (new FormData(e.currentTarget).get("q") as string || "").trim();
              if (q.length >= 2) router.push(`/search?q=${encodeURIComponent(q)}`);
            }}
          >
            <div className="relative grow">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-4 text-navy-300" />
              <input
                name="q"
                placeholder={t("search.placeholder")}
                className="w-full h-9 rounded-full border border-navy-200 bg-[var(--color-surface)] ps-9 pe-3 text-sm outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100"
              />
            </div>
          </form>

          <div className="ms-auto flex items-center gap-1.5">
            {/* Sync status */}
            <SyncPill open={syncOpen} onToggle={setSyncOpen} />
            {/* Language switcher */}
            <div className="relative">
              <button className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg hover:bg-navy-50 text-navy-700 text-xs font-medium" onClick={() => setUserMenu(userMenu === "lang" ? false : "lang")} id="lang-switch">
                <Globe className="size-4" />
                <span className="hidden sm:inline uppercase">{lang}</span>
              </button>
              {userMenu === "lang" && (
                <div className="absolute end-0 mt-2 w-32 bg-white rounded-xl border border-[var(--color-line)] shadow-[var(--shadow-float)] py-1 z-50 animate-pop">
                  {(["ar", "fr", "en"] as const).map((l) => (
                    <button
                      key={l}
                      className={`w-full text-start px-3 py-2 text-xs hover:bg-navy-50 ${lang === l ? "font-semibold text-navy-900" : "text-navy-600"}`}
                      onClick={() => {
                        setLang(l);
                        setUserMenu(false);
                      }}
                    >
                      {l === "ar" ? t("common.arabic") : l === "fr" ? t("common.french") : t("common.english")}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Notifications */}
            <div className="relative">
              <button
                className="relative p-2 rounded-lg hover:bg-navy-50 text-navy-700"
                onClick={() => {
                  setNotifOpen(!notifOpen);
                  if (!notifOpen) void loadNotifs();
                }}
                aria-label={t("notif.title")}
              >
                <Bell className="size-4" />
                {unread > 0 && <span className="absolute top-1 end-1 size-2 rounded-full bg-rose-500" />}
              </button>
              {notifOpen && (
                <div className="absolute end-0 mt-2 w-80 bg-white rounded-xl border border-[var(--color-line)] shadow-[var(--shadow-float)] z-50 animate-pop">
                  <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-line)]">
                    <p className="text-xs font-semibold text-navy-900">{t("notif.title")}</p>
                    <button
                      className="text-[11px] text-teal-700 hover:underline"
                      onClick={async () => {
                        await apiFetch("/api/notifications", { method: "POST", body: { action: "mark_all_read" } }).catch(() => {});
                        void loadNotifs();
                      }}
                    >
                      {t("notif.markAllRead")}
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[var(--color-line)]">
                    {notifs.length === 0 && <p className="px-4 py-6 text-center text-xs text-navy-400">{t("notif.noNotifications")}</p>}
                    {notifs.map((n) => (
                      <button
                        key={n.id}
                        className="w-full text-start px-4 py-3 hover:bg-navy-50"
                        onClick={async () => {
                          if (!n.read) {
                            await apiFetch("/api/notifications", { method: "POST", body: { action: "read", id: n.id } }).catch(() => {});
                            void loadNotifs();
                          }
                        }}
                      >
                        <p className="text-xs font-medium text-navy-900">{t(n.title)}</p>
                        {n.body && <p className="text-[11px] text-navy-500 mt-0.5 line-clamp-2">{n.body}</p>}
                      </button>
                    ))}
                  </div>
                  <p className="px-4 py-2.5 text-[10px] text-navy-300 border-t border-[var(--color-line)]">{t("notif.localNote")}</p>
                </div>
              )}
            </div>
            {/* User menu */}
            <div className="relative">
              <button className="flex items-center gap-2 h-9 px-2 rounded-lg hover:bg-navy-50" onClick={() => setUserMenu(userMenu === "user" ? false : "user")}>
                <span className="size-7 rounded-full bg-navy-900 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {user.full_name.split(" ").slice(0, 2).map((w) => w[0]).join("")}
                </span>
                <span className="hidden md:inline text-xs font-medium text-navy-800 max-w-28 truncate">{user.full_name}</span>
                <ChevronDown className="size-3.5 text-navy-400" />
              </button>
              {userMenu === "user" && (
                <div className="absolute end-0 mt-2 w-52 bg-white rounded-xl border border-[var(--color-line)] shadow-[var(--shadow-float)] py-1 z-50 animate-pop">
                  <div className="px-4 py-2.5 border-b border-[var(--color-line)]">
                    <p className="text-xs font-semibold text-navy-900 truncate">{user.full_name}</p>
                    <p className="text-[10px] text-navy-400">
                      {t(
                        user.role === "super_admin" ? "users.roleSuperAdmin" : user.role === "admin" ? "users.roleAdmin" : user.role === "teacher" ? "users.roleTeacher" : "users.roleParent"
                      )}
                    </p>
                  </div>
                  <Link href={`/${portalKey}/profile`} className="block px-4 py-2.5 text-xs text-navy-700 hover:bg-navy-50">
                    {t("nav.profile")}
                  </Link>
                  <button onClick={logout} className="w-full text-start px-4 py-2.5 text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-2">
                    <LogOut className="size-3.5" /> {t("auth.logout")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Offline banner */}
        {!online && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-800 text-xs px-4 sm:px-6 py-2 flex items-center gap-2">
            <WifiOff className="size-3.5 shrink-0" /> {t("sync.offlineBanner")}
          </div>
        )}
        {/* Demo banner */}
        {school.demo_mode && (
          <div className="bg-teal-600 text-white text-xs px-4 sm:px-6 py-1.5 font-medium">{t("app.demoMode")}</div>
        )}
        {/* Conflict banner */}
        {conflicts.length > 0 && (
          <div className="bg-rose-50 border-b border-rose-200 text-rose-700 text-xs px-4 sm:px-6 py-2">
            <div className="flex items-center gap-2 flex-wrap">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span className="font-medium">{t("sync.conflictTitle")}:</span>
              <span className="truncate">{t("sync.conflictBody")}</span>
            </div>
            <div className="mt-2 space-y-1">
              {conflicts.slice(0, 3).map((c) => (
                <div key={c.uuid} className="flex items-center gap-2">
                  <span className="font-mono text-[10px] bg-white border border-rose-200 rounded px-1.5 py-0.5 truncate max-w-40">{c.url} {c.method}</span>
                  <button className="px-2 py-0.5 rounded bg-white border border-rose-200 hover:bg-rose-100" onClick={() => resolve(c.uuid, "keepServer")}>
                    {t("sync.keepServer")}
                  </button>
                  <button className="px-2 py-0.5 rounded bg-white border border-rose-200 hover:bg-rose-100" onClick={() => resolve(c.uuid, "keepMine")}>
                    {t("sync.keepMine")}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <main className="grow px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">{children}</main>

        {/* Mobile bottom nav */}
        <MobileNav nav={nav.filter((n) => n.mobile)} />
      </div>
    </div>
  );
}

function SyncPill({ open, onToggle }: { open: boolean; onToggle: (v: boolean) => void }) {
  const { t, fmtNumber } = useLang();
  const { online, pending, failed, items, syncing, lastSync, doSync, conflicts, resolve, dropItem } = useApp();
  // Priority: conflict > failed > syncing > pending > offline > synced.
  const pill = syncing ? (
    <button id="sync-pill" onClick={() => onToggle(!open)} className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-teal-50 border border-teal-100 text-teal-700 text-xs font-medium">
      <RefreshCw className="size-3.5 animate-spin" /> {t("sync.syncing")}
    </button>
  ) : conflicts.length > 0 ? (
    <button id="sync-pill" onClick={() => onToggle(!open)} className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-100">
      <AlertTriangle className="size-3.5" /> {t("sync.conflicts", { n: fmtNumber(conflicts.length) })}
    </button>
  ) : failed > 0 ? (
    <button id="sync-pill" onClick={() => onToggle(!open)} className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-100" title={t("sync.failed")}>
      <AlertTriangle className="size-3.5" /> {t("sync.failed")}
    </button>
  ) : pending > 0 ? (
    <button
      id="sync-pill"
      onClick={() => onToggle(!open)}
      className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-xs font-medium hover:bg-amber-100"
      title={t("sync.retry")}
    >
      <RefreshCw className="size-3.5" />
      <span>{fmtNumber(pending)}</span>
    </button>
  ) : !online ? (
    <span className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-navy-50 border text-navy-500 text-xs font-medium">
      <WifiOff className="size-3.5" /> {t("sync.offline")}
    </span>
  ) : (
    <button id="sync-pill" onClick={() => onToggle(!open)} className="hidden sm:flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-teal-50 border border-teal-100 text-teal-700 text-xs font-medium hover:bg-teal-100">
      <Wifi className="size-3.5" /> {t("sync.synced")}
    </button>
  );
  return (
    <div className="relative">
      {pill}
      {open && (
        <div className="absolute end-0 mt-2 w-80 bg-white rounded-xl border border-[var(--color-line)] shadow-[var(--shadow-float)] z-50 animate-pop">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--color-line)]">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-navy-900">{t("sync.center")}</p>
              <p className="text-[10px] text-navy-400">
                {lastSync ? t("sync.lastSync", { time: new Date(lastSync).toLocaleTimeString() }) : t("sync.neverSynced")}
              </p>
            </div>
            <button className="text-[11px] text-teal-700 hover:underline" onClick={() => void doSync()}>
              {t("sync.retry")}
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--color-line)]">
            {items.length === 0 && (
              <p className="px-4 py-6 text-center text-xs text-navy-400">{t("sync.allSynced")}</p>
            )}
            {items.map((it) => (
              <div key={it.uuid} className="px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] bg-navy-50 border border-[var(--color-line)] rounded px-1.5 py-0.5 truncate max-w-44">{it.method} {it.url.replace(/^\/api\//, "")}</span>
                  {it.status === "conflict" ? (
                    <span className="ms-auto shrink-0 text-[10px] font-medium text-rose-700">{t("sync.conflictShort")}</span>
                  ) : it.attempts > 0 ? (
                    <span className="ms-auto shrink-0 text-[10px] font-medium text-rose-700">{t("sync.itemFailed")} · {t("sync.attempts", { n: fmtNumber(it.attempts) })}</span>
                  ) : (
                    <span className="ms-auto shrink-0 text-[10px] font-medium text-amber-700">{t("sync.itemPending")}</span>
                  )}
                </div>
                {it.status === "conflict" ? (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <button className="px-2 py-0.5 rounded bg-white border border-rose-200 hover:bg-rose-100 text-[10px]" onClick={() => resolve(it.uuid, "keepServer")}>
                      {t("sync.keepServer")}
                    </button>
                    <button className="px-2 py-0.5 rounded bg-white border border-rose-200 hover:bg-rose-100 text-[10px]" onClick={() => resolve(it.uuid, "keepMine")}>
                      {t("sync.keepMine")}
                    </button>
                  </div>
                ) : it.attempts > 0 ? (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="text-[10px] text-navy-400">{t("sync.failedHint")}</span>
                    <button className="ms-auto px-2 py-0.5 rounded bg-white border border-[var(--color-line)] hover:bg-navy-50 text-[10px] text-navy-600" onClick={() => dropItem(it.uuid)}>
                      {t("sync.dismiss")}
                    </button>
                  </div>
                ) : (
                  <p className="text-[10px] text-navy-400 mt-1">{t("sync.pendingNote")}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}


function MobileNav({ nav }: { nav: NavItem[] }) {
  const { t } = useLang();
  const pathname = usePathname();
  if (!nav.length) return null;
  return (
    <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-[var(--color-line)] flex">
      {nav.slice(0, 5).map((item) => {
        const active = pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link key={item.href} href={item.href} className={`flex flex-col items-center gap-1 grow py-2 text-[10px] ${active ? "text-navy-900 font-semibold" : "text-navy-400"}`}>
            <NavIcon name={item.icon} className="size-5" />
            <span className="truncate max-w-16">{t(item.labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
