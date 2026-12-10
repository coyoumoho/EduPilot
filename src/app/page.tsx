import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { schoolIdOf } from "@/lib/licenses";
import { getSettings } from "@/lib/settings";
import LoginPage from "@/app/login/page";

export default async function Home() {
  const user = await auth();
  // Tenant scoping: settings for the visitor's school (session-derived),
  // defaulting to the platform school for anonymous visitors.
  const SID = user ? schoolIdOf(user) : 1;
  const settings = getSettings(SID);
  // The setup wizard is the bootstrap (school 1) flow: only gate anonymous
  // visitors on it — signed-in users always continue to their portal.
  if (settings.setup_complete !== "1" && !user) redirect("/setup");
  if (user) {
    if (user.role === "teacher") redirect("/teacher/dashboard");
    if (user.role === "parent") redirect("/parent/dashboard");
    redirect("/admin/dashboard");
  }
  // anonymous visitors see the sign-in screen directly (no redirect)
  return <LoginPage />;
}
