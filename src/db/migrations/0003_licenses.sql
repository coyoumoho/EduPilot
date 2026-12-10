-- EduPilot — upgrade 0003: School License & User Management System.
-- ADDITIVE ONLY: no table is dropped or rebuilt; all existing rows are backfilled
-- with safe defaults so demo and production data survive untouched.

-- ---------------------------------------------------------------- schools
CREATE TABLE IF NOT EXISTS schools (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_fr TEXT,
  name_ar TEXT,
  address TEXT,
  phone TEXT,
  email TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- subscription plans (editable by Platform Owner, no code changes needed)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  max_admins INTEGER NOT NULL DEFAULT 2,
  max_teachers INTEGER NOT NULL DEFAULT 10,
  max_parents INTEGER NOT NULL DEFAULT 250,
  max_students INTEGER NOT NULL DEFAULT 200,
  max_devices INTEGER,
  is_custom INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  price_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- school licenses
CREATE TABLE IF NOT EXISTS school_licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER NOT NULL REFERENCES schools(id),
  plan_id INTEGER NOT NULL REFERENCES subscription_plans(id),
  license_no TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trial','active','grace','expired','suspended')),
  activated_at TEXT,
  expires_at TEXT,
  grace_days INTEGER NOT NULL DEFAULT 14,
  last_validated_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_licenses_school ON school_licenses(school_id);

-- ---------------------------------------------------------------- subscription history
CREATE TABLE IF NOT EXISTS subscription_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER NOT NULL REFERENCES schools(id),
  license_id INTEGER REFERENCES school_licenses(id),
  old_plan_id INTEGER REFERENCES subscription_plans(id),
  new_plan_id INTEGER REFERENCES subscription_plans(id),
  action TEXT NOT NULL,
  note TEXT,
  actor_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- invitations (activation tokens — never store passwords or student PII in QR)
CREATE TABLE IF NOT EXISTS invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER REFERENCES schools(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  token TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('setup_link','invitation_code','qr_card')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','activated','expired','revoked')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_invitations_user ON invitations(user_id);
CREATE INDEX IF NOT EXISTS ix_invitations_status ON invitations(status);

-- ---------------------------------------------------------------- bulk import jobs
CREATE TABLE IF NOT EXISTS import_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  school_id INTEGER REFERENCES schools(id),
  kind TEXT NOT NULL CHECK (kind IN ('teachers','parents')),
  filename TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','imported','failed','cancelled')),
  total INTEGER NOT NULL DEFAULT 0,
  imported INTEGER NOT NULL DEFAULT 0,
  duplicates INTEGER NOT NULL DEFAULT 0,
  invalid INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  rows_json TEXT,
  report_json TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- login rate limiting
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip TEXT,
  success INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_login_attempts_user_time ON login_attempts(username, created_at);

-- ---------------------------------------------------------------- parent-student relationship audit trail
CREATE TABLE IF NOT EXISTS relationship_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  parent_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  details TEXT,
  actor_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_relhist_parent ON relationship_history(parent_id);

-- ---------------------------------------------------------------- users additions (school scoping + account lifecycle + sub-role profiles)
ALTER TABLE users ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1; -- school scoping (integrity enforced at app level)
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN perm_profile TEXT;
ALTER TABLE users ADD COLUMN created_by INTEGER REFERENCES users(id);

-- ---------------------------------------------------------------- people tables school scoping
ALTER TABLE teachers ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE parents ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE students ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------- seed the default school, plans and its license (idempotent)
INSERT OR IGNORE INTO subscription_plans (code, name, max_admins, max_teachers, max_parents, max_students) VALUES
  ('STARTER', 'Starter', 2, 10, 250, 200),
  ('STANDARD', 'Standard', 5, 30, 900, 700),
  ('PROFESSIONAL', 'Professional', 10, 100, 2500, 2000);

INSERT OR IGNORE INTO schools (id, code, name_en, name_fr, name_ar) VALUES
  (1, 'SCH-0001',
   COALESCE((SELECT value FROM settings WHERE key = 'school_name_en'), 'EduPilot School'),
   COALESCE((SELECT value FROM settings WHERE key = 'school_name_fr'), 'EduPilot School'),
   COALESCE((SELECT value FROM settings WHERE key = 'school_name_ar'), 'EduPilot School'));

INSERT OR IGNORE INTO school_licenses (school_id, plan_id, license_no, status, activated_at, expires_at, grace_days, last_validated_at)
SELECT 1, id, 'LIC-0001', 'active', datetime('now'), datetime('now', '+365 days'), 14, datetime('now')
FROM subscription_plans WHERE code = 'PROFESSIONAL';

UPDATE users SET school_id = 1 WHERE school_id IS NULL;
UPDATE teachers SET school_id = 1 WHERE school_id IS NULL;
UPDATE parents SET school_id = 1 WHERE school_id IS NULL;
UPDATE students SET school_id = 1 WHERE school_id IS NULL;
