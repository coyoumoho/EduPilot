import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";

/**
 * EduPilot database layer.
 * SQLite (better-sqlite3) — synchronous, transactional, server-side only.
 * The SQLite database IS the centralized backend store for this deployment:
 * every client (browser, tablet, phone) talks to it through the Next.js API
 * routes in `src/app/api/**`. Clients additionally keep an offline outbox
 * (localStorage) and replay it through /api/sync/push when connectivity
 * returns — see `src/lib/offline.ts` and the `sync_log` table.
 */

// Deployment-aware data directory:
// - ZCode Sites / container runtimes set DATA_DIR (writable, e.g. /data) —
//   the SQLite files live there so they never touch the read-only app dir.
// - Local dev leaves DATA_DIR unset — files stay in <project>/data as before.
// Entitlement layer (0006) needs the same resolution for its key/cache files.
export const DATA_DIR = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, "edupilot")
  : path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "edupilot.db");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

type DBGlobal = typeof globalThis & { __edupilotDb?: Database.Database };

function open(): Database.Database {
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

// Reuse the same connection across dev-server hot reloads.
const g = globalThis as DBGlobal;
export const db: Database.Database = g.__edupilotDb ?? open();
if (!g.__edupilotDb) g.__edupilotDb = db;

/** Run pending SQL migrations from src/db/migrations (ordered by filename). */
export function migrate(): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const applied = new Set(
    (db.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map((r) => r.name)
  );
  const dir = path.join(process.cwd(), "src", "db", "migrations");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort() : [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const run = db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
    });
    run();
    console.log(`[edupilot] applied migration: ${file}`);
  }
}

migrate();
bootstrapSuperAdmin();

/**
 * STARTUP SAFETY NET — ensures the platform Super Admin exists on every
 * launch. If for any reason no super_admin row is present (fresh DB, manual
 * deletion, corrupted seed), this function creates one with the deployment
 * bootstrap credentials:
 *
 *   Email:     touilebabdelmounim74@gmail.com
 *   Password:  12345
 *
 * must_change_password is 0 so the Super Admin can access the portal
 * immediately upon login (no forced /change-password redirect). The Super
 * Admin is expected to change the password voluntarily from the settings
 * panel after first login.
 *
 * This runs AFTER migrations, so migration 0009 has already had a chance
 * to set the credentials. This function is the runtime guarantee that a
 * super_admin ALWAYS exists, even if someone tampered with the DB.
 */
function bootstrapSuperAdmin(): void {
  const row = db.prepare("SELECT COUNT(*) as n FROM users WHERE role = 'super_admin'").get() as { n: number };
  if (row.n > 0) return; // a super_admin already exists — nothing to do

  const passwordHash = bcrypt.hashSync("12345", 10);
  db.prepare(
    `INSERT INTO users (username, password_hash, role, full_name, email, phone, active, must_change_password, school_id, status, is_demo)
     VALUES (?,?,?,?,?,?,1,0,1,'active',0)`
  ).run(
    "touilebabdelmounim74",
    passwordHash,
    "super_admin",
    "Platform Super Admin",
    "Touilebabdelmounim74@gmail.com",
    null
  );
  console.log("[edupilot] bootstrapped platform Super Admin (touilebabdelmounim74@gmail.com / 12345)");
}

/** Small typed helpers used across API routes. */
export function all<T = Record<string, unknown>>(sql: string, params: Record<string, unknown> | unknown[] = []): T[] {
  return db.prepare(sql).all(...toParams(params)) as T[];
}

export function get<T = Record<string, unknown>>(sql: string, params: Record<string, unknown> | unknown[] = []): T | undefined {
  return db.prepare(sql).get(...toParams(params)) as T | undefined;
}

export function run(sql: string, params: Record<string, unknown> | unknown[] = []): { changes: number; lastInsertRowid: number | bigint } {
  const res = db.prepare(sql).run(...toParams(params));
  return { changes: res.changes, lastInsertRowid: Number(res.lastInsertRowid) };
}

export function tx<T>(fn: () => T): T {
  return db.transaction(fn)() as T;
}

function toParams(params: Record<string, unknown> | unknown[]): unknown[] {
  return Array.isArray(params) ? params : [params];
}
