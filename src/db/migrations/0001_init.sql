-- EduPilot — initial schema
-- Normalized, indexed, transactional SQLite schema for a school management system.

-- ---------------------------------------------------------------- settings
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- ---------------------------------------------------------------- users / auth
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin','admin','teacher','parent')),
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  teacher_id INTEGER REFERENCES teachers(id),
  parent_id INTEGER REFERENCES parents(id),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  next INTEGER NOT NULL DEFAULT 1
);

-- ---------------------------------------------------------------- academic structure
CREATE TABLE IF NOT EXISTS academic_years (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS terms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  UNIQUE(academic_year_id, name)
);

CREATE TABLE IF NOT EXISTS grade_levels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  level_order INTEGER NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_fr TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  coefficient REAL NOT NULL DEFAULT 1 CHECK (coefficient > 0),
  is_demo INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- staff
CREATE TABLE IF NOT EXISTS teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  name_ar TEXT,
  gender TEXT CHECK (gender IN ('male','female')),
  email TEXT,
  phone TEXT,
  address TEXT,
  specialization TEXT,
  hire_date TEXT,
  base_salary REAL,
  archived INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  grade_level_id INTEGER NOT NULL REFERENCES grade_levels(id),
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  room TEXT,
  capacity INTEGER NOT NULL DEFAULT 30,
  homeroom_teacher_id INTEGER REFERENCES teachers(id),
  archived INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(name, academic_year_id)
);
CREATE INDEX ix_classes_year_level ON classes(academic_year_id, grade_level_id);

CREATE TABLE IF NOT EXISTS teacher_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  UNIQUE(teacher_id, class_id, subject_id, academic_year_id)
);
CREATE INDEX ix_ta_teacher ON teacher_assignments(teacher_id, academic_year_id);
CREATE INDEX ix_ta_class ON teacher_assignments(class_id, academic_year_id);

CREATE TABLE IF NOT EXISTS timetable_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  term_id INTEGER REFERENCES terms(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 1=Monday ... 6=Saturday, 0=Sunday
  start_time TEXT NOT NULL, -- HH:MM
  end_time TEXT NOT NULL,
  room TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ix_timetable_class ON timetable_sessions(class_id, day_of_week, start_time);
CREATE INDEX ix_timetable_teacher ON timetable_sessions(teacher_id, day_of_week, start_time);

-- ---------------------------------------------------------------- families
CREATE TABLE IF NOT EXISTS parents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  name_ar TEXT,
  relationship TEXT NOT NULL DEFAULT 'father' CHECK (relationship IN ('father','mother','guardian')),
  phone TEXT,
  phone_2 TEXT,
  email TEXT,
  address TEXT,
  occupation TEXT,
  national_id TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  name_ar TEXT,
  gender TEXT NOT NULL CHECK (gender IN ('male','female')),
  birth_date TEXT,
  address TEXT,
  photo_url TEXT,
  enrollment_date TEXT NOT NULL,
  grade_level_id INTEGER REFERENCES grade_levels(id),
  class_id INTEGER REFERENCES classes(id),
  emergency_contact_name TEXT,
  emergency_contact_phone TEXT,
  blood_type TEXT,
  medical_notes TEXT, -- restricted: requires students.medical permission
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived','graduated','transferred')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_students_class ON students(class_id, status);
CREATE INDEX ix_students_level ON students(grade_level_id);
CREATE INDEX ix_students_name ON students(last_name, first_name);

CREATE TABLE IF NOT EXISTS student_parent_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  parent_id INTEGER NOT NULL REFERENCES parents(id),
  is_primary INTEGER NOT NULL DEFAULT 1,
  financial_responsibility INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  UNIQUE(student_id, parent_id)
);
CREATE INDEX ix_links_parent ON student_parent_links(parent_id);
CREATE INDEX ix_links_student ON student_parent_links(student_id);

-- ---------------------------------------------------------------- attendance
CREATE TABLE IF NOT EXISTS attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  session_id INTEGER REFERENCES timetable_sessions(id),
  subject_id INTEGER REFERENCES subjects(id),
  date TEXT NOT NULL, -- YYYY-MM-DD
  status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  reason TEXT,
  note TEXT,
  recorded_by INTEGER REFERENCES users(id),
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- one record per (student, date, session) — session 0 means whole-day
CREATE UNIQUE INDEX ux_attendance_unique ON attendance_records(student_id, date, COALESCE(session_id, 0));
CREATE INDEX ix_attendance_class_date ON attendance_records(class_id, date);
CREATE INDEX ix_attendance_student ON attendance_records(student_id, date);

-- ---------------------------------------------------------------- homework
CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL REFERENCES classes(id),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  title TEXT NOT NULL,
  description TEXT,
  assigned_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  term_id INTEGER REFERENCES terms(id),
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_assignments_class ON assignments(class_id, due_date);

CREATE TABLE IF NOT EXISTS assignment_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS assignment_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  submitted INTEGER NOT NULL DEFAULT 0,
  submitted_at TEXT,
  note TEXT,
  UNIQUE(assignment_id, student_id)
);

-- ---------------------------------------------------------------- grades
CREATE TABLE IF NOT EXISTS grade_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE, -- exam | quiz | homework | participation | project
  name_en TEXT NOT NULL,
  name_fr TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  default_coefficient REAL NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS grades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  term_id INTEGER REFERENCES terms(id),
  category_id INTEGER REFERENCES grade_categories(id),
  title TEXT,
  score REAL NOT NULL CHECK (score >= 0),
  max_score REAL NOT NULL DEFAULT 20 CHECK (max_score > 0),
  coefficient REAL NOT NULL DEFAULT 1 CHECK (coefficient >= 0),
  exam_date TEXT NOT NULL,
  graded_by INTEGER REFERENCES users(id),
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (score <= max_score)
);
CREATE INDEX ix_grades_student ON grades(student_id, term_id, subject_id);
CREATE INDEX ix_grades_class_subject ON grades(class_id, subject_id, term_id);

-- ---------------------------------------------------------------- finance
CREATE TABLE IF NOT EXISTS fee_structures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('registration','tuition','transport','canteen','supplies','other')),
  amount REAL NOT NULL CHECK (amount > 0),
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  grade_level_id INTEGER REFERENCES grade_levels(id), -- NULL = all levels
  recurring INTEGER NOT NULL DEFAULT 0, -- 1 = billed monthly
  active INTEGER NOT NULL DEFAULT 1,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no TEXT NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  academic_year_id INTEGER NOT NULL REFERENCES academic_years(id),
  period TEXT, -- 'YYYY-MM' for monthly fees
  issue_date TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('draft','unpaid','partial','paid','void')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_invoices_student ON invoices(student_id, status);
CREATE INDEX ix_invoices_period ON invoices(period);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  fee_structure_id INTEGER REFERENCES fee_structures(id),
  amount REAL NOT NULL CHECK (amount >= 0)
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no TEXT NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  amount REAL NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','cheque','transfer','card','other')),
  payment_date TEXT NOT NULL,
  reference TEXT,
  notes TEXT,
  received_by INTEGER REFERENCES users(id),
  client_uuid TEXT UNIQUE, -- offline idempotency key
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_payments_student ON payments(student_id);
CREATE INDEX ix_payments_date ON payments(payment_date);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount REAL NOT NULL CHECK (amount > 0)
);
CREATE INDEX ix_alloc_payment ON payment_allocations(payment_id);
CREATE INDEX ix_alloc_invoice ON payment_allocations(invoice_id);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('salary','rent','electricity','water','supplies','maintenance','transport','other')),
  description TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  expense_date TEXT NOT NULL,
  paid_to TEXT,
  reference TEXT,
  recorded_by INTEGER REFERENCES users(id),
  client_uuid TEXT UNIQUE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_expenses_date ON expenses(expense_date);
CREATE INDEX ix_expenses_category ON expenses(category, expense_date);

-- ---------------------------------------------------------------- communication
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('all','parents','teachers','staff','class')),
  class_id INTEGER REFERENCES classes(id),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','urgent')),
  author_id INTEGER REFERENCES users(id),
  publish_date TEXT NOT NULL,
  expiry_date TEXT,
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_announcements_publish ON announcements(publish_date);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  type TEXT NOT NULL DEFAULT 'info',
  link TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_notifications_user ON notifications(user_id, read);

CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL REFERENCES students(id),
  teacher_id INTEGER NOT NULL REFERENCES teachers(id),
  subject_id INTEGER REFERENCES subjects(id),
  date TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'neutral' CHECK (category IN ('positive','concern','neutral')),
  note TEXT NOT NULL,
  visible_to_parent INTEGER NOT NULL DEFAULT 1,
  client_uuid TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_observations_student ON observations(student_id, date);

-- ---------------------------------------------------------------- documents / audit / sync
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_type TEXT NOT NULL, -- student | assignment | expense | school
  owner_id INTEGER,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  uploaded_by INTEGER REFERENCES users(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  details TEXT, -- JSON, no sensitive student data
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_audit_user ON audit_logs(user_id, created_at);

CREATE TABLE IF NOT EXISTS sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  device_id TEXT,
  client_uuid TEXT NOT NULL UNIQUE,
  entity TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('create','update','delete')),
  payload TEXT,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','conflict','rejected','duplicate')),
  result_ref_id INTEGER,
  message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- updated_at triggers
CREATE TRIGGER trg_users_upd   AFTER UPDATE ON users      WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE users      SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_teachers_upd AFTER UPDATE ON teachers WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE teachers   SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_classes_upd AFTER UPDATE ON classes    WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE classes    SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_parents_upd AFTER UPDATE ON parents    WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE parents    SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_students_upd AFTER UPDATE ON students  WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE students  SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_attendance_upd AFTER UPDATE ON attendance_records WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE attendance_records SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_assignments_upd AFTER UPDATE ON assignments WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE assignments SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_grades_upd AFTER UPDATE ON grades WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE grades SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_invoices_upd AFTER UPDATE ON invoices WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE invoices SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_payments_upd AFTER UPDATE ON payments WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE payments SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_expenses_upd AFTER UPDATE ON expenses WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE expenses SET updated_at = datetime('now') WHERE id = NEW.id; END;
CREATE TRIGGER trg_announcements_upd AFTER UPDATE ON announcements WHEN NEW.updated_at = OLD.updated_at BEGIN UPDATE announcements SET updated_at = datetime('now') WHERE id = NEW.id; END;
