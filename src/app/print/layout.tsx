import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";

export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const user = await auth();
  if (!user) redirect("/login");
  return (
    <div className="min-h-screen bg-white print-page">
      <div className="max-w-3xl mx-auto p-6">{children}</div>
    </div>
  );
}
