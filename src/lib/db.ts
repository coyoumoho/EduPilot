import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";

export const DATA_DIR = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, "edupilot")
  : path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "edupilot.db");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

type DBGlobal = typeof globalThis & {
  __edupilotDb?: Database.Database;
  __edupilotBootstrapped?: boolean;
};

function open(): Database.Database {
  const database = new Database(DB_PATH);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  return database;
}

const g = globalThis as DBGlobal;
export const db: Database.Database = g.__edupilotDb ?? open();
if (!g.__edupilotDb) g.__edupilotDb = db;

function hasColumn(tableName: string, columnName: string): boolean {
  const safeTable = tableName.replace(/[^a-zA-Z0-9_]/g, "");
  const cols = db.prepare(`PRAGMA table_info(${safeTable})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name.toLowerCase() === columnName.toLowerCase());
}

/**
 * ينفّذ نصوص SQL مع فحص الأعمدة قبل ALTER TABLE ... ADD COLUMN
 * لتفادي خطأ duplicate column name (مثل school_id).
 */
function execIdempotentSql(sql: string): void {
  const statements = sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of statements) {
    const match = stmt.match(
      /^ALTER\s+TABLE\s+["`[]?([a-zA-Z0-9_]+)["`\]?]?\s+ADD\s+(?:COLUMN\s+)?["`[]?([a-zA-Z0-9_]+)["`\]?]?/i
    );

    if (match) {
      const tableName = match[1];
      const columnName = match[2];
      if (hasColumn(tableName, columnName)) {
        continue; // العمود موجود أصلاً، نتجاوز هذا الأمر بأمان
      }
    }

    db.exec(`${stmt};`);
  }
}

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
  const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
    : [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const runMigration = db.transaction(() => {
      execIdempotentSql(sql);
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
    });
    runMigration();
    console.log(`[edupilot] applied migration: ${file}`);
  }
}

function bootstrapSuperAdmin(): void {
  const row = db.prepare("SELECT COUNT(*) as n FROM users WHERE role = 'super_admin'").get() as { n: number };
  if (row.n > 0) return;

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

function ensureRuntimeReady(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (g.__edupilotBootstrapped) return;
  migrate();
  bootstrapSuperAdmin();
  g.__edupilotBootstrapped = true;
}

/** Small typed helpers used across API routes. */
export function all<T = Record<string, unknown>>(sql: string, params: Record<string, unknown> | unknown[] = []): T[] {
  ensureRuntimeReady();
  return db.prepare(sql).all(...toParams(params)) as T[];
}

export function get<T = Record<string, unknown>>(sql: string, params: Record<string, unknown> | unknown[] = []): T | undefined {
  ensureRuntimeReady();
  return db.prepare(sql).get(...toParams(params)) as T | undefined;
}

export function run(sql: string, params: Record<string, unknown> | unknown[] = []): { changes: number; lastInsertRowid: number | bigint } {
  ensureRuntimeReady();
  const res = db.prepare(sql).run(...toParams(params));
  return { changes: res.changes, lastInsertRowid: Number(res.lastInsertRowid) };
}

export function tx<T>(fn: () => T): T {
  ensureRuntimeReady();
  return db.transaction(fn)() as T;
}

function toParams(params: Record<string, unknown> | unknown[]): unknown[] {
  return Array.isArray(params) ? params : [params];
}