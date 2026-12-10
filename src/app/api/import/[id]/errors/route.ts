import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fail, guard } from "@/lib/permissions";
import { get } from "@/lib/db";

/** GET /api/import/[id]/errors — downloadable error report (CSV). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const job = get<{ id: number; school_id: number; kind: string; rows_json: string | null; report_json: string | null }>(
    "SELECT id, school_id, kind, rows_json, report_json FROM import_jobs WHERE id = ?",
    [Number(raw) || 0]
  );
  if (!job) return fail("not_found", 404, "job_not_found");
  if (user.role !== "super_admin" && job.school_id !== user.school_id) return fail("forbidden", 403, "cross_school_access");

  const lines: string[] = ["row_no,username,status,errors"];
  if (job.report_json) {
    // final report takes precedence (carries every row's final status)
    const rep = JSON.parse(job.report_json) as { results?: { row_no: number; username: string; status: string; errors: string[] }[] };
    for (const r of rep.results ?? []) {
      if (r.status === "imported") continue;
      lines.push(`${r.row_no},"${r.username}","${r.status}","${r.errors.join("; ").replace(/"/g, '""')}"`);
    }
  } else {
    const rows = job.rows_json ? JSON.parse(job.rows_json) as { row_no: number; status: string; errors: string[]; fields: Record<string, string> }[] : [];
    for (const r of rows) {
      if (r.status === "valid") continue;
      lines.push(`${r.row_no},"${r.fields?.username ?? ""}","${r.status}","${r.errors.join("; ").replace(/"/g, '""')}"`);
    }
  }
  const csv = "\uFEFF" + lines.join("\n");
  return new NextResponse(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="import-${job.id}-errors.csv"` },
  });
}
