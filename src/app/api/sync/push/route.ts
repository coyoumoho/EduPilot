import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { run, get } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";
import { syncDenial } from "@/lib/subscription";
import { finance, teacher, people, academics, communication, upgrade, accounts } from "@/lib/sync-routes";

/**
 * Offline synchronization endpoint.
 *
 * The client outbox replays each queued mutation here. We re-invoke the SAME
 * route handler functions with a synthetic Request that carries the session
 * cookie, so permissions, validation and audit logging behave exactly like an
 * online call. Idempotency:
 *  - handlers write clientUuid into the entity and/or sync_log
 *  - sync_log.client_uuid is UNIQUE → a replayed batch cannot duplicate rows
 * Conflicts are detected by handlers comparing row.updated_at to body.baseUpdatedAt.
 *
 * TENANT SECURITY: before a queued operation is replayed, `tenantPreflight`
 * verifies that every targeted record (URL id or body FK reference) belongs
 * to the replaying user's school — a School A admin's queued edit aimed at a
 * School B record is rejected and logged as failed in sync_log. Replayed
 * handlers re-check scope server-side too (defense in depth).
 *
 * SUBSCRIPTION ENFORCEMENT (upgrade 0005): the whole endpoint is refused with
 * 403 subscription_* when the school's subscription is inactive/suspended/
 * expired. The offline client keeps its outbox queued and retries — nothing
 * is lost, the queue simply waits for reactivation.
 */

interface ReplayPayload {
  uuid: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  body?: Record<string, unknown>;
  createdAt?: number;
  deviceId?: string;
}

import type { RouteRegistryEntry } from "@/lib/sync-routes/types";

const BASE_ROUTES: RouteRegistryEntry[] = [
  { prefix: /^\/api\/students$/, load: () => import("@/app/api/students/route") },
  { prefix: /^\/api\/students\/\d+$/, load: () => import("@/app/api/students/[id]/route") },
  { prefix: /^\/api\/students\/import$/, load: () => import("@/app/api/students/import/route") },
];

const ROUTES: RouteRegistryEntry[] = [...BASE_ROUTES, ...finance, ...teacher, ...people, ...academics, ...communication, ...upgrade, ...accounts];

/** Tenant-owned entity tables reachable through an /api/<entity>/<id> replay
 *  URL — the target row is verified BEFORE the handler runs. */
const ID_ENTITY_TABLES: { pattern: RegExp; table: string }[] = [
  { pattern: /^\/api\/students\/(\d+)$/, table: "students" },
  { pattern: /^\/api\/payments\/(\d+)$/, table: "payments" },
  { pattern: /^\/api\/expenses\/(\d+)$/, table: "expenses" },
  { pattern: /^\/api\/assignments\/(\d+)$/, table: "assignments" },
  { pattern: /^\/api\/parents\/(\d+)$/, table: "parents" },
  { pattern: /^\/api\/teachers\/(\d+)$/, table: "teachers" },
  { pattern: /^\/api\/users\/(\d+)$/, table: "users" },
  { pattern: /^\/api\/timetable\/(\d+)$/, table: "timetable_sessions" },
  { pattern: /^\/api\/classes\/(\d+)$/, table: "classes" },
  { pattern: /^\/api\/announcements\/(\d+)$/, table: "announcements" },
];

/** Foreign-key references carried inside queued POST bodies: field → owning
 *  table. Only positive integer ids are checked; missing records are left to
 *  the handler's own validation (same behavior as before). */
const BODY_FK_FIELDS: Record<string, string> = {
  student_id: "students",
  class_id: "classes",
  parent_id: "parents",
  teacher_id: "teachers",
  subject_id: "subjects",
  term_id: "terms",
  conversation_id: "parent_conversations",
  invoice_id: "invoices",
  grade_level_id: "grade_levels",
  academic_year_id: "academic_years",
};

/** Returns "school_mismatch" when a targeted record exists but belongs to
 *  ANOTHER school, null when the replay may proceed. Records that do not
 *  exist at all are ignored here (the handler keeps its own 404/validation). */
function tenantPreflight(path: string, method: string, body: Record<string, unknown> | undefined, sid: number): string | null {
  // 1) [id] routes: the row being mutated must be our school's
  for (const e of ID_ENTITY_TABLES) {
    const m = path.match(e.pattern);
    if (m) {
      const id = Number(m[1]);
      const row = get<{ school_id: number }>(`SELECT school_id FROM ${e.table} WHERE id = ?`, [id]);
      if (row && row.school_id !== sid) return "school_mismatch";
    }
  }
  // 2) queued creates: every referenced parent record must be our school's
  if (method.toUpperCase() === "POST" && body) {
    for (const [field, table] of Object.entries(BODY_FK_FIELDS)) {
      const raw = body[field];
      if (raw === undefined || raw === null || raw === "") continue;
      const id = Number(raw);
      if (!Number.isInteger(id) || id <= 0) continue;
      const row = get<{ school_id: number }>(`SELECT school_id FROM ${table} WHERE id = ?`, [id]);
      if (row && row.school_id !== sid) return "school_mismatch";
    }
  }
  return null;
}

export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  const SID = schoolIdOf(user);

  // Subscription gate (upgrade 0005) — a school whose subscription is
  // inactive/suspended (or whose license expired past grace) may not push.
  // The platform Super Admin is never data-syncing a school domain, but the
  // gate applies uniformly to keep one code path.
  const denial = syncDenial(SID, "push");
  if (denial) {
    return NextResponse.json({ ok: false, code: denial }, { status: 403 });
  }

  const payload = (await req.json()) as ReplayPayload;
  if (!payload?.uuid || !payload?.method || !payload?.url) {
    return NextResponse.json({ ok: false, code: "bad_request" }, { status: 400 });
  }

  // 1) duplicate short-circuit — this clientUuid was already applied
  const seen = get<{ status: string }>("SELECT status FROM sync_log WHERE client_uuid = ?", [payload.uuid]);
  if (seen) {
    return NextResponse.json({ ok: true, data: { status: seen.status === "conflict" ? "conflict" : "duplicate" } });
  }

  const jar = await cookies();
  const sessionCookie = jar.get("edupilot_session")?.value ?? "";
  const handlerModule = await resolveRoute(payload.url);
  if (!handlerModule) {
    logEntry(user.id, payload, "rejected", "unknown_route", undefined, SID);
    return NextResponse.json({ ok: true, data: { status: "rejected", message: "unknown_route" } });
  }

  const methodKey = Object.keys(handlerModule).find((k) => k.toUpperCase() === payload.method.toUpperCase());
  const handler = methodKey ? (handlerModule[methodKey] as unknown) : undefined;
  if (typeof handler !== "function") {
    logEntry(user.id, payload, "rejected", "method_not_allowed", undefined, SID);
    return NextResponse.json({ ok: true, data: { status: "rejected", message: "method_not_allowed" } });
  }

  // tenant preflight: the queued operation must only touch our school's records
  const mismatch = tenantPreflight(pathOf(payload.url), payload.method, payload.body, SID);
  if (mismatch) {
    logEntry(user.id, payload, "rejected", mismatch, undefined, SID);
    return NextResponse.json({ ok: true, data: { status: "rejected", message: "school_mismatch" } });
  }

  try {
    const body = { ...(payload.body ?? {}), clientUuid: payload.uuid, deviceId: payload.deviceId };
    // NextRequest (not plain Request): replayed handlers rely on req.nextUrl
    // for their query params — a plain Request would crash them.
    const synthetic = new NextRequest(`http://localhost${payload.url}`, {
      method: payload.method,
      headers: { "Content-Type": "application/json", cookie: `edupilot_session=${sessionCookie}` },
      body: JSON.stringify(body),
    });
    // Dynamic route handlers read their params from the second (ctx) argument —
    // every replayable dynamic segment in the registry is [id], so synthesize it.
    const dynId = pathOf(payload.url).match(/\/(\d+)(?:\/|$)/)?.[1];
    const ctx = { params: Promise.resolve({ id: dynId }) };
    const res = await handler(synthetic, ctx);
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      code?: string;
      data?: unknown;
      serverVersion?: unknown;
    };

    if (res.status === 409 || json?.code === "conflict") {
      logEntry(user.id, payload, "conflict", json?.code, undefined, SID);
      recordConflict(user.id, payload, json?.serverVersion ?? null);
      return NextResponse.json({ ok: true, data: { status: "conflict", serverVersion: json?.serverVersion ?? null, message: json?.code } });
    }
    if (!json?.ok) {
      // replay of a mutation the server now refuses (validation / perms)
      logEntry(user.id, payload, "rejected", json?.code ?? `http_${res.status}`, undefined, SID);
      return NextResponse.json({ ok: true, data: { status: "rejected", message: json?.code ?? `http_${res.status}` } });
    }
    logEntry(user.id, payload, "applied", null, undefined, SID);
    markResolved(user.id, payload);
    return NextResponse.json({ ok: true, data: { status: "applied", result: json.data ?? null } });
  } catch {
    logEntry(user.id, payload, "rejected", "server_error", undefined, SID);
    return NextResponse.json({ ok: true, data: { status: "error", message: "server_error" } });
  }
}

function pathOf(url: string): string {
  return url.split("?")[0];
}

async function resolveRoute(url: string): Promise<Record<string, unknown> | null> {
  const path = pathOf(url);
  for (const entry of ROUTES) {
    if (entry.prefix.test(path)) {
      const mod = (await entry.load()) as unknown as Record<string, unknown>;
      return mod;
    }
  }
  return null;
}

function logEntry(userId: number, payload: ReplayPayload, status: string, message?: string | null, refId?: unknown, schoolId?: number): void {
  try {
    // PATCH/PUT replay logs are updates: the sync_log.operation column has a
    // CHECK (create|update|delete), so normalize patch/put → update — otherwise
    // the insert fails silently and duplicate replay detection never fires.
    const rawOp = payload.method.toLowerCase();
    const operation = rawOp === "patch" || rawOp === "put" ? "update" : rawOp;
    run(
      "INSERT INTO sync_log (user_id, device_id, client_uuid, entity, operation, payload, status, result_ref_id, message, school_id) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [userId, payload.deviceId ?? null, payload.uuid, payload.url, operation, JSON.stringify(payload.body ?? {}), status, refId ?? null, message ?? null, schoolId ?? null]
    );
  } catch {
    // duplicate client_uuid on race replay — that IS the idempotency guard
  }
}

/** Persist a server-side conflict record for attention/resolution. */
function recordConflict(userId: number, payload: ReplayPayload, serverVersion: unknown): void {
  try {
    run(
      `INSERT INTO sync_conflicts (user_id, entity, client_uuid, client_payload, server_version, device_id)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(entity, client_uuid) DO UPDATE SET
         client_payload = excluded.client_payload,
         server_version = excluded.server_version,
         status = 'pending', resolved_at = NULL`,
      [userId, payload.url, payload.uuid, JSON.stringify(payload.body ?? {}), serverVersion ? JSON.stringify(serverVersion) : null, payload.deviceId ?? null]
    );
  } catch {
    /* best effort — the client keeps its own conflict state too */
  }
}

/** A replay that applies after a conflict means the client's version won. */
function markResolved(userId: number, payload: ReplayPayload): void {
  try {
    run(
      "UPDATE sync_conflicts SET status = 'kept_client', resolved_at = datetime('now') WHERE entity = ? AND client_uuid = ? AND status = 'pending'",
      [payload.url, payload.uuid]
    );
  } catch {
    /* ignore */
  }
  void userId;
}
