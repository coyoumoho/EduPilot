import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ChangePasswordClient } from "./change-password-client";

/**
 * /change-password — first-login forced password change (Phase 2).
 * Reached from the login response when must_change_password is set; the
 * portal layouts also redirect here for that flag, and every guard()-protected
 * API returns password_change_required until the password is changed.
 * Upgrade 0005: the platform Super Admin (seeded with a temporary password)
 * lands here on first sign-in and is routed to /owner/dashboard afterwards.
 */
export default async function ChangePasswordPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (!user.must_change_password) {
    // already compliant — send to the right portal
    if (user.role === "teacher") redirect("/teacher/dashboard");
    if (user.role === "parent") redirect("/parent/dashboard");
    if (user.role === "super_admin") redirect("/owner/dashboard");
    redirect("/admin/dashboard");
  }

  return <ChangePasswordClient fullName={user.full_name} username={user.username} role={user.role} />;
}
