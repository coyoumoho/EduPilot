import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { can } from "@/lib/permissions";
import UsersClient from "./users-client";

/** Server guard: only holders of users.manage (super_admin) see this page. */
export default async function UsersPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (!can(user, "users.manage")) redirect("/admin/dashboard");
  return <UsersClient />;
}
