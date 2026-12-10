import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getSettings } from "@/lib/settings";
import { can } from "@/lib/permissions";
import { PortalShell, type NavItem } from "@/components/layout/portal-shell";

/**
 * Platform Super Admin portal (Phase 8 + upgrade 0005) — completely
 * separated from the school administration dashboard. Only the
 * `platform.manage` permission — held exclusively by the single seeded
 * platform Super Admin account (Touilebabdelmounim74@gmail.com) — may enter.
 * School owners (role admin + owner profile) are redirected away.
 */
export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const user = await auth();
  if (!user) redirect("/login");
  // Phase 2 — first-login forced password change gate (server-side)
  if (user.must_change_password) redirect("/change-password");
  if (!can(user, "platform.manage")) redirect("/admin/dashboard");

  const s = getSettings(schoolIdOf(user));
  const nav: NavItem[] = [
    { href: "/owner/dashboard", labelKey: "nav.dashboard", icon: "dashboard", mobile: true },
    { href: "/owner/plans", labelKey: "nav.plans", icon: "license", mobile: true },
    { href: "/owner/security", labelKey: "owner.security", icon: "security", mobile: true },
    { href: "/admin/dashboard", labelKey: "nav.schoolAdmin", icon: "school", mobile: true },
  ];

  return (
    <PortalShell
      nav={nav}
      portalKey="owner"
      user={{ full_name: user.full_name, role: user.role, is_demo: !!user.is_demo }}
      school={{ name: s.school_name_ar, logo: s.logo, demo_mode: s.demo_mode === "1" }}
    >
      {children}
    </PortalShell>
  );
}
