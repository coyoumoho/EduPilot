import { NextRequest, NextResponse } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/** POST /api/students/import — CSV with columns:
 *  first_name, last_name, name_ar, gender (male|female), birth_date (YYYY-MM-DD), class_name */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "students.write");
  if (denied) return denied;
  const SID = schoolIdOf(user);
  const { csv } = (await req.json()) as { csv?: string };
  if (!csv) return fail("bad_request", 400, "missing csv");

  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return fail("bad_request", 400, "empty csv");

  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const idx = (name: string) => header.indexOf(name);
  const iFirst = idx("first_name");
  const iLast = idx("last_name");
  if (iFirst < 0 || iLast < 0) return fail("bad_request", 400, "columns required: first_name,last_name");

  const classMap = new Map<string, number>();
  for (const c of all<{ id: number; name: string }>("SELECT id, name FROM classes WHERE school_id = ?", [SID])) classMap.set(c.name.toLowerCase(), c.id);
  const classIdFor = (name?: string | null) => (name ? classMap.get(name.trim().toLowerCase()) ?? null : null);

  let imported = 0;
  let skipped = 0;
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const first = (cells[iFirst] ?? "").trim();
    const last = (cells[iLast] ?? "").trim();
    if (!first || !last) {
      skipped++;
      continue;
    }
    const studentNo = nextNumber("student", "S-");
    const exists = get("SELECT id FROM students WHERE student_no = ? AND school_id = ?", [studentNo, SID]);
    if (exists) {
      skipped++;
      continue;
    }
    const gender = (cells[idx("gender")] ?? "").toLowerCase().startsWith("f") ? "female" : "male";
    const birth = cells[idx("birth_date")] || null;
    const className = cells[idx("class_name")] || null;
    run(
      `INSERT INTO students (student_no, first_name, last_name, name_ar, gender, birth_date, enrollment_date, class_id, status, is_demo, school_id)
       VALUES (?,?,?,?,?,?,date('now','localtime'),?,'active',?,?)`,
      [studentNo, first, last, cells[idx("name_ar")] || null, gender, birth, classIdFor(className), user.is_demo ? 1 : 0, SID]
    );
    imported++;
  }
  auditLog(user.id, "import", "student", undefined, { imported, skipped });
  return ok({ n: imported, m: skipped });
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
