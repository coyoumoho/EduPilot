import Database from "better-sqlite3";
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
const DATA_DIR = process.env.DATA_DIR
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
