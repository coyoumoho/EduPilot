import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";
import { teacherClassIds } from "@/lib/permissions";
import { currentAcademicYearId } from "@/lib/settings";
import { MessagesView } from "@/components/messages/messages-view";

/** Teacher messaging center — conversations tied to students of the assigned classes only. */
export default async function TeacherMessagesPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role !== "teacher") redirect(user.role === "parent" ? "/parent/messages" : "/admin/messages");

  const yearId = currentAcademicYearId() ?? -1;
  const ids = teacherClassIds(user, yearId);
  const students =
    ids.length && ids[0] !== -1
      ? all<{ id: number; name: string; class_name: string | null }>(
          `SELECT s.id, s.first_name || ' ' || s.last_name name, c.name class_name
           FROM students s JOIN classes c ON c.id = s.class_id
           WHERE s.class_id IN (${ids.join(",")}) AND s.status = 'active' AND c.academic_year_id = ?
           ORDER BY s.last_name LIMIT 200`,
          [yearId]
        )
      : [];

  const sids = students.map((s) => s.id);
  const links = sids.length
    ? all<{ student_id: number; parent_id: number; name: string }>(
        `SELECT l.student_id, l.parent_id, p.first_name || ' ' || p.last_name name
         FROM student_parent_links l JOIN parents p ON p.id = l.parent_id
         WHERE l.student_id IN (${sids.map(() => "?").join(",")})`,
        sids
      )
    : [];

  const candidates = students.map((s) => ({
    id: s.id,
    name: s.name,
    class_name: s.class_name,
    parents: links.filter((l) => l.student_id === s.id).map((l) => ({ parent_id: l.parent_id, name: l.name })),
  }));

  return <MessagesView portal="teacher" openCandidates openable={{ students: candidates }} />;
}
