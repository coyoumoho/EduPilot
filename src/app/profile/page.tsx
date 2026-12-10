import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

/**
 * /profile is a legacy entry point: it redirects to the signed-in user's
 * portal profile page (admin/teacher/parent), which renders inside that
 * portal's shell. Anonymous visitors are sent to sign in.
 */
export default async function ProfileRedirect() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role === "teacher") redirect("/teacher/profile");
  if (user.role === "parent") redirect("/parent/profile");
  redirect("/admin/profile");
}
