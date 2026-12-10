import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getSettings } from "@/lib/settings";
import { PortalShell, type NavItem } from "@/components/layout/portal-shell";
import { getLang, getDict } from "@/lib/i18n";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await auth();
  if (!user) redirect("/login");
  // Phase 2 — first-login forced password change gate (server-side)
  if (user.must_change_password) redirect("/change-password");
  if (user.role === "teacher") redirect("/teacher/dashboard");
  if (user.role === "parent") redirect("/parent/dashboard");

  const s = getSettings(schoolIdOf(user));
  const lang = getLang(undefined);
  const nav: NavItem[] = [
    { href: "/admin/dashboard", labelKey: "nav.dashboard", icon: "dashboard", mobile: true },
    { href: "/admin/students", labelKey: "nav.students", icon: "students", mobile: true },
    { href: "/admin/qr", labelKey: "nav.qrCards", icon: "qrcode" },
    { href: "/admin/parents", labelKey: "nav.parents", icon: "parents" },
    { href: "/admin/teachers", labelKey: "nav.teachers", icon: "teachers" },
    { href: "/admin/classes", labelKey: "nav.classes", icon: "classes" },
    { href: "/admin/subjects", labelKey: "nav.subjects", icon: "subjects" },
    { href: "/admin/academics", labelKey: "nav.academics", icon: "academics" },
    { href: "/admin/timetable", labelKey: "nav.timetable", icon: "timetable" },
    { href: "/admin/attendance", labelKey: "nav.attendance", icon: "attendance" },
    { href: "/scan", labelKey: "nav.scan", icon: "scan" },
    { href: "/admin/progress", labelKey: "nav.progress", icon: "progress" },
    { href: "/admin/announcements", labelKey: "nav.announcements", icon: "announcements" },
    { href: "/admin/messages", labelKey: "nav.messages", icon: "messages" },
    { href: "/admin/finance", labelKey: "nav.finance", icon: "finance", mobile: true },
    { href: "/admin/finance/intelligence", labelKey: "nav.financeIQ", icon: "financeIQ" },
    { href: "/admin/reports", labelKey: "nav.reports", icon: "reports" },
    ...(user.role === "admin"
      ? ([
          { href: "/admin/users", labelKey: "nav.users", icon: "users" },
          { href: "/admin/settings", labelKey: "nav.settings", icon: "settings", mobile: true },
          { href: "/admin/audit", labelKey: "nav.audit", icon: "audit" },
          { href: "/admin/backup", labelKey: "nav.backup", icon: "backup" },
        ] as NavItem[])
      : []),
    ...(user.role === "super_admin"
      ? ([
          { href: "/owner/dashboard", labelKey: "nav.ownerConsole", icon: "license", mobile: true },
          { href: "/admin/users", labelKey: "nav.users", icon: "users" },
          { href: "/admin/settings", labelKey: "nav.settings", icon: "settings", mobile: true },
          { href: "/admin/audit", labelKey: "nav.audit", icon: "audit" },
          { href: "/admin/backup", labelKey: "nav.backup", icon: "backup" },
        ] as NavItem[])
      : []),
  ];

  void lang;
  void getDict;

  return (
    <PortalShell
      nav={nav}
      portalKey="admin"
      user={{ full_name: user.full_name, role: user.role, is_demo: !!user.is_demo }}
      school={{ name: s.school_name_ar, logo: s.logo, demo_mode: s.demo_mode === "1" }}
    >
      {children}
    </PortalShell>
  );
}
