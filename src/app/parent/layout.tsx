import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getSettings } from "@/lib/settings";
import { PortalShell, type NavItem } from "@/components/layout/portal-shell";
import { ChildSwitcher } from "@/components/layout/child-switcher";

export default async function ParentLayout({ children }: { children: React.ReactNode }) {
  const user = await auth();
  if (!user) redirect("/login");
  // Phase 2 — first-login forced password change gate (server-side)
  if (user.must_change_password) redirect("/change-password");
  if (user.role !== "parent") redirect(user.role === "teacher" ? "/teacher/dashboard" : "/admin/dashboard");

  const s = getSettings(schoolIdOf(user));
  const nav: NavItem[] = [
    { href: "/parent/dashboard", labelKey: "nav.home", icon: "dashboard", mobile: true },
    { href: "/parent/grades", labelKey: "nav.grades", icon: "grades", mobile: true },
    { href: "/parent/progress", labelKey: "nav.progress", icon: "progress" },
    { href: "/parent/attendance", labelKey: "nav.attendance", icon: "attendance", mobile: true },
    { href: "/parent/homework", labelKey: "nav.homework", icon: "homework", mobile: true },
    { href: "/parent/timetable", labelKey: "nav.myTimetable", icon: "timetable" },
    { href: "/parent/finance", labelKey: "nav.finance", icon: "finance" },
    { href: "/parent/announcements", labelKey: "nav.announcements", icon: "announcements" },
    { href: "/parent/messages", labelKey: "nav.messages", icon: "messages" },
  ];

  return (
    <PortalShell
      nav={nav}
      portalKey="parent"
      user={{ full_name: user.full_name, role: user.role, is_demo: !!user.is_demo }}
      school={{ name: s.school_name_ar, logo: s.logo, demo_mode: s.demo_mode === "1" }}
    >
      <ChildSwitcher />
      {children}
    </PortalShell>
  );
}
