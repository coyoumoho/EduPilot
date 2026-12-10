import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { MessagesView } from "@/components/messages/messages-view";

/** Administration messaging center — conversations for every student, opening rights. */
export default async function AdminMessagesPage() {
  const user = await auth();
  if (!user) redirect("/login");
  if (user.role === "teacher") redirect("/teacher/messages");
  if (user.role === "parent") redirect("/parent/messages");

  const yearId = currentAcademicYearId() ?? -1;
  const students = all<{ id: number; name: string; class_name: string | null; parents: { parent_id: number; name: string }[] }>(
    `SELECT s.id, s.first_name || ' ' || s.last_name name, c.name class_name
     FROM students s LEFT JOIN classes c ON c.id = s.class_id
     WHERE s.status = 'active' AND c.academic_year_id = ?
     ORDER BY s.last_name LIMIT 400`,
    [yearId]
  );

  const ids = students.map((s) => s.id);
  const links = ids.length
    ? all<{ student_id: number; parent_id: number; name: string }>(
        `SELECT l.student_id, l.parent_id, p.first_name || ' ' || p.last_name name
         FROM student_parent_links l JOIN parents p ON p.id = l.parent_id
         WHERE l.student_id IN (${ids.map(() => "?").join(",")})`,
        ids
      )
    : [];

  const candidates = students.map((s) => ({
    id: s.id,
    name: s.name,
    class_name: s.class_name,
    parents: links.filter((l) => l.student_id === s.id).map((l) => ({ parent_id: l.parent_id, name: l.name })),
  }));

  return <MessagesView portal="admin" openCandidates openable={{ students: candidates }} />;
}
