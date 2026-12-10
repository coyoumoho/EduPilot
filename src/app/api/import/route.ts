import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { auth, auditLog, nextNumber } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { parseWorkbook, validateRows, createJob, TEMPLATES, type ImportKind } from "@/lib/importer";
import { schoolIdOf } from "@/lib/licenses";

/**
 * Bulk Excel/CSV import (Phase 5).
 * GET  /api/import                      — job history (users.manage)
 * GET  /api/import?template=teachers|parents — ready-to-use .xlsx template
 * POST /api/import (multipart file)     — parse + validate + preview job
 */

export async function GET(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const template = req.nextUrl.searchParams.get("template") as ImportKind | null;
  if (template === "teachers" || template === "parents") {
    const denied = guard(user, "users.manage");
    if (denied) return denied;
    const XLSX = await import("xlsx");
    const tpl = TEMPLATES[template];
    const ws = XLSX.utils.json_to_sheet([tpl.example], { header: tpl.headers });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, template);
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    auditLog(user.id, "download_template", "import", undefined, { kind: template });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="edupilot-${template}-template.xlsx"`,
      },
    });
  }

  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const schoolId = Number(req.nextUrl.searchParams.get("school_id")) || schoolIdOf(user);
  const rows = all(
    `SELECT j.id, j.kind, j.filename, j.status, j.total, j.imported, j.duplicates, j.invalid, j.failed,
       j.created_at, u.username created_by_username
     FROM import_jobs j LEFT JOIN users u ON u.id = j.created_by
     WHERE j.school_id = ? ORDER BY j.id DESC LIMIT 50`,
    [schoolId]
  );
  return ok({ rows, total: rows.length });
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  const kindGuard = user.role === "admin" || user.role === "super_admin" ? null : fail("forbidden", 403);
  if (denied) return denied;
  if (kindGuard) return kindGuard;

  const form = await req.formData().catch(() => null);
  if (!form) return fail("bad_request", 400, "multipart_required");
  const kind = String(form.get("kind") ?? "") as ImportKind;
  if (kind !== "teachers" && kind !== "parents") return fail("bad_request", 400, "invalid_kind");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("bad_request", 400, "file_required");
  if (file.size > 5 * 1024 * 1024) return fail("payload_too_large", 413, "file_too_large");

  const schoolId = Number(form.get("school_id")) || schoolIdOf(user);
  const buf = Buffer.from(await file.arrayBuffer());
  const fileHash = crypto.createHash("sha256").update(buf).digest("hex");

  // same-file protection: an identical file already imported for this school is re-flagged on preview
  const prior = get<{ id: number; imported: number }>(
    "SELECT id, imported FROM import_jobs WHERE file_hash = ? AND school_id = ? AND kind = ? AND status = 'imported' LIMIT 1",
    [fileHash, schoolId, kind]
  );

  const parsed = await parseWorkbook(buf);
  if (!parsed.length) return fail("bad_request", 400, "empty_file");

  const { rows, summary } = validateRows(kind, parsed, schoolId);
  if (prior && summary.valid > 0) {
    // rows would duplicate an already-imported file — surface them as duplicates
    for (const r of rows) {
      if (r.status === "valid") {
        r.status = "duplicate";
        r.errors.push("file_already_imported");
        summary.valid -= 1;
        summary.duplicates += 1;
      }
    }
  }

  const jobId = createJob(kind, file.name, fileHash, schoolId, rows, summary, user.id);
  auditLog(user.id, "import_preview", "import", jobId, { kind, ...summary, filename: file.name, prior_job: prior?.id ?? null });

  return ok({
    job_id: jobId,
    kind,
    filename: file.name,
    summary,
    rows,
    prior_import: prior ? { id: prior.id, imported: prior.imported } : null,
  }, 201);
}

// keep references used
void nextNumber;
void run;
