import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { all } from "@/lib/db";

export async function GET() {
  const user = await auth();
  if (!user || user.role !== "parent" || !user.parent_id) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }
  const children = all(
    `SELECT s.id, s.first_name || ' ' || s.last_name AS full_name, c.name AS class_name, s.student_no
     FROM student_parent_links spl
     JOIN students s ON s.id = spl.student_id
     LEFT JOIN classes c ON c.id = s.class_id
     WHERE spl.parent_id = ? AND s.status = 'active'
     ORDER BY s.first_name`,
    [user.parent_id]
  );
  return NextResponse.json({ ok: true, data: { children } });
}
