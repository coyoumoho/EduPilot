import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId } from "@/lib/settings";
import { ProgressFeed } from "@/components/progress/progress-view";

/** Teacher progress intelligence — students of the assigned classes only (server-scoped). */
export default async function TeacherProgressPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role !== "teacher") redirect(user.role === "parent" ? "/parent/grades" : "/admin/progress");

  const yearId = currentAcademicYearId() ?? -1;
  const ids = teacherClassIds(user, yearId);
  const classes =
    ids.length && ids[0] !== -1
      ? all<{ id: number; name: string }>(
          `SELECT c.id, c.name FROM classes c WHERE c.id IN (${ids.join(",")}) AND c.academic_year_id = ? AND archived = 0 ORDER BY c.name`,
          [yearId]
        )
      : [];

  return <ProgressFeed canAcknowledge classes={classes} />;
}
