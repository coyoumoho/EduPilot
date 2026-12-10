import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getSettings } from "@/lib/settings";
import { PortalShell, type NavItem } from "@/components/layout/portal-shell";

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  const user = await auth();
  if (!user) redirect("/login");
  // Phase 2 — first-login forced password change gate (server-side)
  if (user.must_change_password) redirect("/change-password");
  if (user.role !== "teacher" && user.role !== "admin" && user.role !== "super_admin") redirect("/parent/dashboard");

  const s = getSettings(schoolIdOf(user));
  const nav: NavItem[] = [
    { href: "/teacher/dashboard", labelKey: "nav.dashboard", icon: "dashboard", mobile: true },
    { href: "/teacher/attendance", labelKey: "nav.takeAttendance", icon: "attendance", mobile: true },
    { href: "/scan", labelKey: "nav.scan", icon: "scan", mobile: true },
    { href: "/teacher/grades", labelKey: "nav.grades", icon: "grades", mobile: true },
    { href: "/teacher/progress", labelKey: "nav.progress", icon: "progress" },
    { href: "/teacher/homework", labelKey: "nav.homework", icon: "homework" },
    { href: "/teacher/observations", labelKey: "nav.observations", icon: "observations" },
    { href: "/teacher/timetable", labelKey: "nav.myTimetable", icon: "timetable", mobile: true },
    { href: "/teacher/classes", labelKey: "nav.myClasses", icon: "classes" },
    { href: "/teacher/messages", labelKey: "nav.messages", icon: "messages" },
  ];

  return (
    <PortalShell
      nav={nav}
      portalKey="teacher"
      user={{ full_name: user.full_name, role: user.role, is_demo: !!user.is_demo }}
      school={{ name: s.school_name_ar, logo: s.logo, demo_mode: s.demo_mode === "1" }}
    >
      {children}
    </PortalShell>
  );
}
