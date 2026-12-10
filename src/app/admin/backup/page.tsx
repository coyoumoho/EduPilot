import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/permissions";
import BackupClient from "./backup-client";

/** Server guard: only holders of backup.manage (super_admin) see this page. */
export default async function BackupPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (!can(user, "backup.manage")) redirect("/admin/dashboard");
  return <BackupClient />;
}
