-- EduPilot — upgrade 0002: QR credentials, financial intelligence,
-- progress insights, timetable generation, parent communication center,
-- sync devices/conflicts. Additive only — no existing table is altered
-- destructively; all prior data is preserved.

-- ---------------------------------------------------------------- QR system
CREATE TABLE student_qr_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  token TEXT NOT NULL,                 -- the QR payload itself: random, NO personal data
  token_hash TEXT NOT NULL UNIQUE,     -- SHA-256(token), lookup key for scanning
  token_preview TEXT NOT NULL,         -- last 4 chars, safe to display
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  issued_by INTEGER REFERENCES users(id),
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  rotated_from INTEGER REFERENCES student_qr_codes(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_qr_student ON student_qr_codes(student_id, status);
CREATE UNIQUE INDEX ux_qr_one_active ON student_qr_codes(student_id) WHERE status = 'active';

CREATE TABLE attendance_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL,
  student_id INTEGER REFERENCES students(id),   -- NULL when the token is unknown
  class_id INTEGER REFERENCES classes(id),
  date TEXT NOT NULL,
  session_id INTEGER REFERENCES timetable_sessions(id),
  result TEXT NOT NULL CHECK (result IN ('matched','confirmed','duplicate','revoked','unknown')),
  attendance_record_id INTEGER REFERENCES attendance_records(id),
  detail TEXT,
  scanned_by INTEGER REFERENCES users(id),
  device_id TEXT,
  client_uuid TEXT UNIQUE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_scan_date ON attendance_scans(date, created_at);
CREATE INDEX ix_scan_student ON attendance_scans(student_id, date);

-- ------------------------------------------------------- financial intelligence
CREATE TABLE financial_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year_id INTEGER REFERENCES academic_years(id),
  kind TEXT NOT NULL CHECK (kind IN ('overdue','large_outstanding','unusual_income_change','unusual_expense_change')),
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info','warning','critical')),
  student_id INTEGER REFERENCES students(id),   -- NULL = school-wide
  ref_type TEXT,
  ref_id INTEGER,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  amount REAL,
  period TEXT,
  dedup_key TEXT NOT NULL UNIQUE,   -- idempotent recompute (kind + ref + period)
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','dismissed')),
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_fin_alert_status ON financial_alerts(status, severity);

-- ------------------------------------------------------- progress intelligence
CREATE TABLE student_progress_insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  subject_id INTEGER REFERENCES subjects(id),
  kind TEXT NOT NULL CHECK (kind IN ('grade_drop','grade_improvement','attendance_decline','incomplete_assignments','below_pass_mark')),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  data TEXT,                              -- JSON evidence of the comparison
  dedup_key TEXT NOT NULL UNIQUE,        -- idempotent recompute
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','acknowledged')),
  computed_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_prog_insight_student ON student_progress_insights(student_id, status);
CREATE INDEX ix_prog_insight_kind ON student_progress_insights(kind, status);

-- ------------------------------------------------------------- timetable engine
CREATE TABLE timetable_constraints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  config TEXT NOT NULL,                  -- JSON: hours, breaks, workloads, subject hours/class, teacher busy slots
  created_by INTEGER REFERENCES users(id),
  client_uuid TEXT UNIQUE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(academic_year_id)
);

CREATE TABLE timetable_generations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  class_ids TEXT NOT NULL,               -- JSON array of class ids
  params TEXT,                            -- JSON of the generation request
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','applied','failed')),
  result TEXT,                            -- JSON: placed sessions + blockers
  blocker_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  client_uuid TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- -------------------------------------------------- parent communication center
CREATE TABLE parent_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  parent_id INTEGER NOT NULL REFERENCES parents(id),
  title TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  last_message_at TEXT,
  last_message_preview TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(student_id, parent_id)          -- one thread per student-parent pair
);
CREATE INDEX ix_conv_parent ON parent_conversations(parent_id, archived);
CREATE INDEX ix_conv_student ON parent_conversations(student_id);

CREATE TABLE parent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES parent_conversations(id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('staff','parent')),
  sender_user_id INTEGER REFERENCES users(id),
  body TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT,                     -- set ONLY when the server confirmed delivery to the recipient
  read_at TEXT,                          -- set ONLY when the recipient opened the thread
  client_uuid TEXT UNIQUE,               -- offline replay stays idempotent
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_msg_conv ON parent_messages(conversation_id, sent_at);

CREATE TABLE message_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES parent_messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL,
  data TEXT NOT NULL,                    -- base64; small files only (≤ 1.5 MB)
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- sync upgrade
CREATE TABLE devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id),
  name TEXT,
  platform TEXT,
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  registered_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_devices_user ON devices(user_id);

CREATE TABLE sync_conflicts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  entity TEXT NOT NULL,
  client_uuid TEXT NOT NULL,
  client_payload TEXT,                    -- JSON the device wanted to write
  server_version TEXT,                    -- JSON of the current server row
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','kept_server','kept_client')),
  resolved_at TEXT,
  device_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(entity, client_uuid)
);
CREATE INDEX ix_sync_conflicts_status ON sync_conflicts(status, created_at);

-- ------------------------------------------------------------------ alterations
ALTER TABLE timetable_sessions ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;

-- updated_at triggers for the new updatable tables
CREATE TRIGGER trg_qr_upd AFTER UPDATE ON student_qr_codes WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE student_qr_codes SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_fin_alert_upd AFTER UPDATE ON financial_alerts WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE financial_alerts SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_prog_insight_upd AFTER UPDATE ON student_progress_insights WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE student_progress_insights SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_tt_constraints_upd AFTER UPDATE ON timetable_constraints WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE timetable_constraints SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_conv_upd AFTER UPDATE ON parent_conversations WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE parent_conversations SET updated_at = datetime('now') WHERE id = NEW.id; END;
