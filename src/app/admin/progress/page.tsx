import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId } from "@/lib/settings";
import { ProgressFeed } from "@/components/progress/progress-view";

/** Administration progress intelligence — whole school, per-class filter, acknowledge rights. */
export default async function AdminProgressPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role === "teacher") redirect("/teacher/progress");
  if (user.role === "parent") redirect("/parent/grades");

  const yearId = currentAcademicYearId() ?? -1;
  const classes = all<{ id: number; name: string }>(
    "SELECT id, name FROM classes WHERE academic_year_id = ? AND archived = 0 ORDER BY name",
    [yearId]
  );

  return <ProgressFeed canAcknowledge classes={classes} />;
}
