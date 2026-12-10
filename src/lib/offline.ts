"use client";

/**
 * EduPilot offline engine (client side).
 *
 * - `apiFetch()` wraps every mutation with a client-generated idempotency UUID.
 *   If the network is unavailable the mutation goes to a local outbox
 *   (localStorage) instead of being lost, and the UI is told via the
 *   `edupilot-outbox` event + `OutboxQueuedError`.
 * - `syncNow()` replays pending mutations through `/api/sync/push`, which
 *   re-invokes the exact same API route handlers server-side. Replay is
 *   idempotent (sync_log.client_uuid is UNIQUE) so a batch replayed twice
 *   cannot create duplicates.
 * - Conflicts: updates carry baseUpdatedAt; when the server row changed in
 *   the meantime the mutation is flagged `conflict` and the user chooses
 *   between the server version and re-sending theirs.
 */

export const OUTBOX_KEY = "edupilot_outbox";

export interface OutboxItem {
  uuid: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  url: string;
  body?: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  status: "pending" | "conflict";
  conflictServer?: unknown;
  label?: string; // human description for the sync UI
}

export class OutboxQueuedError extends Error {
  constructor() {
    super("queued-offline");
    this.name = "OutboxQueuedError";
  }
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number, message?: string) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

let syncUnauthorized = false;

/** Reset auth guard after a successful login or setup completion. */
export function resetSyncAuthGuard(): void {
  syncUnauthorized = false;
}

function isUnauthenticatedRoute(): boolean {
  if (typeof window === "undefined") return true;
  const pathname = window.location.pathname;
  return pathname.startsWith("/login") || pathname.startsWith("/setup");
}

function readOutbox(): OutboxItem[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]") as OutboxItem[];
  } catch {
    return [];
  }
}

function writeOutbox(items: OutboxItem[]): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent("edupilot-outbox", { detail: items.length }));
}

export function getOutbox(): OutboxItem[] {
  return readOutbox();
}

export function outboxCount(): number {
  return readOutbox().filter((i) => i.status === "pending").length;
}

function newUuid(): string {
  return crypto.randomUUID();
}

// ------------------------------------------------------------ device identity
const DEVICE_KEY = "edupilot_device";

/** Stable random device id, generated once per browser. */
export function getDeviceId(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/** Register/heartbeat this device with the central server (best-effort). */
export async function registerDevice(): Promise<void> {
  if (typeof window === "undefined" || syncUnauthorized || isUnauthenticatedRoute()) {
    return;
  }
  try {
    const res = await fetch("/api/sync/devices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: getDeviceId(),
        name: navigator.userAgent.slice(0, 80),
        platform: navigator.platform || "web",
      }),
    });
    if (res.status === 401) {
      syncUnauthorized = true;
    }
  } catch {
    /* offline — retried with the next sync */
  }
}

export interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  code?: string;
  message?: string;
}

/** Fetch wrapper: parses the JSON envelope and throws typed errors. */
export async function apiFetch<T = unknown>(
  url: string,
  opts: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: Record<string, unknown>; offline?: boolean } = {}
): Promise<T> {
  const method = opts.method ?? "GET";
  const body = opts.body ? ({ ...opts.body } as Record<string, unknown>) : undefined;

  // Mutations get an idempotency key; queue locally when offline.
  if (method !== "GET" && body && !body.clientUuid) body.clientUuid = newUuid();
  const uuid = body?.clientUuid as string | undefined;

  try {
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({ ok: false, code: "bad_json" }))) as ApiResponse<T>;
    if (!res.ok || !json.ok) {
      throw new ApiError(json.code ?? `http_${res.status}`, res.status, json.message);
    }
    if (syncUnauthorized) {
      syncUnauthorized = false;
    }
    return json.data as T;
  } catch (err) {
    const networkDown =
      err instanceof TypeError || (err instanceof Error && err.message.includes("fetch"));
    if (networkDown && method !== "GET" && opts.offline !== false && body && uuid) {
      enqueue({ uuid, method, url, body, createdAt: Date.now(), attempts: 0, status: "pending" });
      throw new OutboxQueuedError();
    }
    if (err instanceof ApiError) throw err;
    throw new ApiError("network", 0);
  }
}

/** GET with graceful offline fallback: returns null when unreachable. */
export async function apiGet<T = unknown>(url: string): Promise<T | null> {
  try {
    return await apiFetch<T>(url);
  } catch {
    return null;
  }
}

function enqueue(item: OutboxItem): void {
  const items = readOutbox();
  items.push(item);
  writeOutbox(items);
}

export interface SyncOutcome {
  uuid: string;
  status: "applied" | "duplicate" | "conflict" | "rejected" | "error";
  serverVersion?: unknown;
  message?: string;
}

/** Replay all pending outbox mutations through the server sync endpoint. */
export async function syncNow(): Promise<{ synced: number; conflicts: number }> {
  if (typeof window === "undefined" || syncUnauthorized || isUnauthenticatedRoute()) {
    return { synced: 0, conflicts: 0 };
  }
  const items = readOutbox().filter((i) => i.status === "pending");
  if (!items.length) return { synced: 0, conflicts: 0 };
  const deviceId = getDeviceId();
  let synced = 0;
  let conflicts = 0;
  const updated = readOutbox();

  for (const item of items) {
    try {
      const res = await fetch("/api/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uuid: item.uuid,
          method: item.method,
          url: item.url,
          body: item.body,
          createdAt: item.createdAt,
          deviceId,
        }),
      });
      if (res.status === 401) {
        syncUnauthorized = true;
        break;
      }
      const json = (await res.json().catch(() => ({ ok: false }))) as {
        ok: boolean;
        data?: { status: SyncOutcome["status"]; serverVersion?: unknown; message?: string };
      };
      const outcome = json.data?.status ?? "error";
      const idx = updated.findIndex((u) => u.uuid === item.uuid);
      if (idx >= 0) {
        if (outcome === "applied" || outcome === "duplicate") {
          updated.splice(idx, 1);
          synced++;
        } else if (outcome === "conflict") {
          updated[idx].status = "conflict";
          updated[idx].conflictServer = json.data?.serverVersion;
          conflicts++;
        } else {
          updated[idx].attempts++;
        }
      }
    } catch {
      // network still down — the item stays pending (NOT failed: the server
      // never saw it). Only a server-side rejection counts as a failure.
      continue;
    }
  }
  writeOutbox(updated);
  return { synced, conflicts };
}

// ------------------------------------------------------------ incremental pull
const PULL_CURSOR_KEY = "edupilot_sync_cursor";

export interface PullResult {
  cursor: string;
  counts: Record<string, number>;
  total: number;
}

/** Incremental download of authorized changes since the last pull.
 *  Never re-transfers unchanged records; safe to call repeatedly. */
export async function pullSince(): Promise<PullResult | null> {
  if (typeof window === "undefined" || syncUnauthorized || isUnauthenticatedRoute()) {
    return null;
  }
  try {
    const since = localStorage.getItem(PULL_CURSOR_KEY) || "1970-01-01T00:00:00Z";
    const res = await fetch(`/api/sync/pull?since=${encodeURIComponent(since)}`, { cache: "no-store" });
    if (res.status === 401) {
      syncUnauthorized = true;
      return null;
    }
    const json = (await res.json().catch(() => null)) as
      | { ok: boolean; data?: { cursor?: string; counts?: Record<string, number> } }
      | null;
    if (!json?.ok || !json.data?.cursor) return null;
    localStorage.setItem(PULL_CURSOR_KEY, json.data.cursor);
    const counts = json.data.counts ?? {};
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (total > 0) window.dispatchEvent(new CustomEvent("edupilot-pull", { detail: { counts, total } }));
    return { cursor: json.data.cursor, counts, total };
  } catch {
    return null; // offline — retried on the next sync cycle
  }
}

/** Resolve a conflict: keepServer drops the local change, keepMine force-overwrites.
 *  Both outcomes are reported to the server so the sync-conflict registry closes. */
export async function resolveConflict(uuid: string, mode: "keepServer" | "keepMine"): Promise<void> {
  const items = readOutbox();
  const idx = items.findIndex((i) => i.uuid === uuid);
  if (idx < 0) return;
  const item = items[idx];
  void fetch("/api/sync/conflicts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entity: item.url,
      client_uuid: uuid,
      mode: mode === "keepServer" ? "keep_server" : "keep_client",
    }),
  }).catch(() => {});
  if (mode === "keepServer") {
    items.splice(idx, 1);
    writeOutbox(items);
    return;
  }
  // keepMine: drop version guard and retry the mutation
  if (item.body) delete item.body.baseUpdatedAt;
  item.status = "pending";
  item.attempts = 0;
  items[idx] = item;
  writeOutbox(items);
  await syncNow();
}

export function dropOutboxItem(uuid: string): void {
  const items = readOutbox().filter((i) => i.uuid !== uuid);
  writeOutbox(items);
}