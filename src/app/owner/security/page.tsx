import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import SecurityClient from "./security-client";

/**
 * /owner/security — Super Admin password management (upgrade 0005).
 *
 * The owner layout already restricts the whole portal to the single platform
 * Super Admin (platform.manage permission), so this page — including its
 * password-change form — is reachable by that account ONLY. It uses the same
 * self-service endpoint as the forced first-login flow (POST /api/profile
 * with the current password), so the old secret is always verified server-side
 * and the change is audit-logged.
 */
export default async function OwnerSecurityPage() {
  const user = await auth();
  if (!user) redirect("/login");
  return <SecurityClient />;
}
