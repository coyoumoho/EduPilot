import { NextRequest } from "next/server";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get, run, tx } from "@/lib/db";
import { currentAcademicYearId } from "@/lib/settings";
import { createAccount, genPassword, logRelation } from "@/lib/accounts";
import { assertLicense, type ActivationMethod } from "@/lib/accounts";
import type { ImportRow } from "@/lib/importer";

/**
 * POST /api/import/[id]/confirm — apply the previewed import. One-shot per
 * job; every row is applied in its own transaction so a single bad row can
 * never roll back the whole import. Returns the final report including the
 * generated temporary passwords (displayed exactly once).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const job = get<{ id: number; school_id: number; kind: string; status: string; rows_json: string | null }>(
    "SELECT id, school_id, kind, status, rows_json FROM import_jobs WHERE id = ?",
    [Number(raw) || 0]
  );
  if (!job) return fail("not_found", 404, "job_not_found");
  if (user.role !== "super_admin" && job.school_id !== user.school_id) return fail("forbidden", 403, "cross_school_access");
  if (job.status !== "preview") return fail("bad_request", 400, "job_not_previewable");

  const body = (await req.json().catch(() => ({}))) as { activation?: ActivationMethod };
  const activation: ActivationMethod = body.activation === "setup_link" ? "setup_link" : "temp_password";

  const rows: ImportRow[] = job.rows_json ? JSON.parse(job.rows_json) : [];
  const schoolId = job.school_id ?? 1;
  const kind = job.kind as "teachers" | "parents";

  interface Result {
    row_no: number;
    username: string;
    password?: string;
    status: "imported" | "duplicate" | "invalid" | "failed";
    errors: string[];
  }
  const results: Result[] = [];
  let imported = 0, duplicates = 0, invalid = 0, failed = 0;

  for (const row of rows) {
    if (row.status === "duplicate") { duplicates++; results.push({ row_no: row.row_no, username: row.fields.username, status: "duplicate", errors: row.errors }); continue; }
    if (row.status === "invalid") { invalid++; results.push({ row_no: row.row_no, username: row.fields.username, status: "invalid", errors: row.errors }); continue; }

    try {
      const f = row.fields;
      // final license check at confirm time (limits may have changed since preview)
      assertLicense(schoolId, kind === "teachers" ? "teachers" : "parents");
      // final username uniqueness race check
      if (get("SELECT id FROM users WHERE username = ?", [f.username])) {
        duplicates++;
        results.push({ row_no: row.row_no, username: f.username, status: "duplicate", errors: ["username_exists"] });
        continue;
      }

      const res = tx(() => {
        if (kind === "teachers") {
          const employeeNo = nextNumber("employee", "T-");
          run(
            `INSERT INTO teachers (employee_no, first_name, last_name, name_ar, gender, email, phone, address, specialization, is_demo, school_id)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [employeeNo, f.first_name, f.last_name, f.name_ar || null,
             f.gender?.startsWith("f") ? "female" : f.gender?.startsWith("m") ? "male" : null,
             f.email || null, f.phone || null, f.address || null, f.specialization || null,
             user.is_demo ? 1 : 0, schoolId]
          );
          const teacherId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
          const account = createAccount({
            username: f.username, role: "teacher", fullName: `${f.first_name} ${f.last_name}`,
            email: f.email || null, phone: f.phone || null, teacherId, activation,
            password: undefined, schoolId, createdBy: user.id, isDemo: user.is_demo ? 1 : 0,
          });
          // optional assignments from the template columns
          const yearId = currentAcademicYearId();
          if (yearId && f.subject_codes) {
            const codes = f.subject_codes.split(/[;,]\s*/).filter(Boolean);
            const classNames = (f.class_names ?? "").split(/[;,]\s*/).filter(Boolean);
            for (const cn of classNames) {
              const cls = get<{ id: number }>("SELECT id FROM classes WHERE name = ?", [cn]);
              if (!cls) continue;
              for (const sc of codes) {
                const subj = get<{ id: number }>("SELECT id FROM subjects WHERE code = ?", [sc.toUpperCase()]);
                if (!subj) continue;
                run("INSERT OR IGNORE INTO teacher_assignments (teacher_id, class_id, subject_id, academic_year_id, is_demo) VALUES (?,?,?,?,?)",
                  [teacherId, cls.id, subj.id, yearId, user.is_demo ? 1 : 0]);
              }
            }
          }
          return account;
        } else {
          const code = nextNumber("parent", "P-");
          run(
            `INSERT INTO parents (code, first_name, last_name, name_ar, relationship, phone, phone_2, email, address, occupation, is_demo, school_id)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [code, f.first_name, f.last_name, f.name_ar || null, f.relationship, f.phone || null,
             f.phone_2 || null, f.email || null, f.address || null, f.occupation || null,
             user.is_demo ? 1 : 0, schoolId]
          );
          const parentId = Number((get<{ id: number }>("SELECT last_insert_rowid() id") ?? { id: 0 }).id);
          const account = createAccount({
            username: f.username, role: "parent", fullName: `${f.first_name} ${f.last_name}`,
            email: f.email || null, phone: f.phone || null, parentId, activation,
            password: undefined, schoolId, createdBy: user.id, isDemo: user.is_demo ? 1 : 0,
          });
          for (const sidRaw of (f.student_ids ?? "").split(",").filter(Boolean)) {
            const sid = Number(sidRaw);
            const s = get<{ id: number }>("SELECT id FROM students WHERE id = ? AND school_id = ?", [sid, schoolId]);
            if (!s) continue;
            const existing = get<{ count: number }>("SELECT COUNT(*) count FROM student_parent_links WHERE student_id = ?", [sid]);
            run("INSERT OR IGNORE INTO student_parent_links (student_id, parent_id, is_primary, financial_responsibility, is_demo, school_id) VALUES (?,?,?,?,?,?)",
              [sid, parentId, (existing?.count ?? 0) === 0 ? 1 : 0, 1, user.is_demo ? 1 : 0, schoolId]);
            logRelation(sid, parentId, "link", user.id, { custody_note: f.custody_note || null, via: "bulk_import" });
          }
          return account;
        }
      });

      imported++;
      results.push({
        row_no: row.row_no, username: f.username,
        status: "imported",
        errors: [],
        password: res.activation.tempPassword,
      });
    } catch (err) {
      const e = err as { denial?: { code: string; usage: { kind: string; used: number; max: number } } };
      if (e.denial) {
        invalid++;
        results.push({ row_no: row.row_no, username: row.fields.username, status: "invalid", errors: [e.denial.code] });
        continue;
      }
      failed++;
      results.push({ row_no: row.row_no, username: row.fields.username, status: "failed", errors: ["row_failed"] });
    }
  }

  const report = {
    total: rows.length, imported, duplicates, invalid, failed,
    credentials: results.filter((r) => r.status === "imported" && r.password).map((r) => ({ row_no: r.row_no, username: r.username, password: r.password as string })),
    results,
  };
  run(
    "UPDATE import_jobs SET status = 'imported', imported = ?, duplicates = ?, invalid = ?, failed = ?, report_json = ? WHERE id = ?",
    [imported, duplicates, invalid, failed, JSON.stringify(report), job.id]
  );
  auditLog(user.id, "import_confirm", "import", job.id, { kind, ...report, credentials: "[redacted]" });

  return ok(report);
}
