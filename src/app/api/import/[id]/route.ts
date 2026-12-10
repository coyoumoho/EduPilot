import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { get } from "@/lib/db";

/** GET /api/import/[id] — job status + preview rows + final report. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "users.manage");
  if (denied) return denied;
  const { id: raw } = await ctx.params;
  const job = get<{
    id: number; school_id: number; kind: string; filename: string; status: string;
    total: number; imported: number; duplicates: number; invalid: number; failed: number;
    rows_json: string | null; report_json: string | null; created_at: string;
  }>("SELECT * FROM import_jobs WHERE id = ?", [Number(raw) || 0]);
  if (!job) return fail("not_found", 404, "job_not_found");
  if (user.role !== "super_admin" && job.school_id !== user.school_id) {
    return fail("forbidden", 403, "cross_school_access");
  }
  return ok({
    ...job,
    rows_json: undefined,
    rows: job.rows_json ? JSON.parse(job.rows_json) : [],
    report: job.report_json ? JSON.parse(job.report_json) : null,
  });
}
