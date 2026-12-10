import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { ok, fail, guard } from "@/lib/permissions";
import { all, get, run } from "@/lib/db";
import { schoolIdOf } from "@/lib/licenses";

/**
 * POST /api/sync/devices — register (or heartbeat) the calling device.
 * Body: { device_id, name?, platform? }. Every browser/tab generates a random
 * device UUID once (localStorage) and presents it with each sync — the server
 * keeps a device registry with last-seen timestamps.
 *
 * GET /api/sync/devices — device registry (admin only) with user + last seen.
 */
export async function POST(req: NextRequest) {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);

  const body = (await req.json().catch(() => null)) as
    | { device_id?: string; name?: string; platform?: string }
    | null;
  const deviceId = String(body?.device_id ?? "").trim();
  if (!deviceId || deviceId.length > 64) return fail("bad_request", 400, "missing_device_id");

  const existing = get<{ id: number }>("SELECT id FROM devices WHERE device_id = ?", [deviceId]);
  if (existing) {
    run("UPDATE devices SET user_id = ?, name = COALESCE(NULLIF(?, ''), name), platform = COALESCE(NULLIF(?, ''), platform), last_seen = datetime('now') WHERE device_id = ?", [
      user.id,
      body?.name ?? null,
      body?.platform ?? null,
      deviceId,
    ]);
    return ok({ device_id: deviceId, registered: false });
  }
  run("INSERT INTO devices (device_id, user_id, name, platform) VALUES (?,?,?,?)", [
    deviceId,
    user.id,
    body?.name ?? null,
    body?.platform ?? null,
  ]);
  return ok({ device_id: deviceId, registered: true }, 201);
}

export async function GET() {
  const user = await auth();
  if (!user) return fail("unauthorized", 401);
  const denied = guard(user, "audit.view");
  if (denied) return denied;

  // tenant scoping: the registry lists only the acting school's devices
  // (super_admin acts as an ordinary member of its session school here)
  const SID = schoolIdOf(user);
  const rows = all<{
    id: number;
    device_id: string;
    user_id: number | null;
    username: string | null;
    role: string | null;
    name: string | null;
    platform: string | null;
    last_seen: string;
    registered_at: string;
  }>(
    `SELECT d.id, d.device_id, d.user_id, u.username, u.role, d.name, d.platform, d.last_seen, d.registered_at
     FROM devices d LEFT JOIN users u ON u.id = d.user_id
     WHERE u.school_id = ?
     ORDER BY d.last_seen DESC LIMIT 100`,
    [SID]
  );
  return ok({ devices: rows });
}
