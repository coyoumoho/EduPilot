import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/permissions";
import SettingsClient from "./settings-client";

/** Server guard: only holders of settings.manage (super_admin) see this page. */
export default async function SettingsPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (!can(user, "settings.manage")) redirect("/admin/dashboard");
  return <SettingsClient />;
}
