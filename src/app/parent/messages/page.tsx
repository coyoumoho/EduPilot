import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { MessagesView } from "@/components/messages/messages-view";

/** Parent messaging center — own children's conversations only (server-enforced). */
export default async function ParentMessagesPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role !== "parent") redirect(user.role === "teacher" ? "/teacher/messages" : "/admin/messages");

  return <MessagesView portal="parent" />;
}
