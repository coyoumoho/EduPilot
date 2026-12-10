-- EduPilot — upgrade 0004: TRUE MULTI-TENANT SCOPING (part 2).
-- ADDITIVE: every existing row keeps its data and is backfilled to school 1
-- (the pre-existing single school). No tenant data is deleted or remapped to
-- another school. The `settings` table is rebuilt row-preserving (INSERT
-- SELECT) because its UNIQUE constraint must become composite — every row is
-- copied 1:1 first, only then is the old table replaced inside the same
-- transaction.

-- ---------------------------------------------------------------- settings
-- Per-school settings: the key uniqueness becomes (school_id, key) so every
-- school keeps its own name, currency, grading rules and current year.
CREATE TABLE settings_new (
  key TEXT NOT NULL,
  value TEXT,
  school_id INTEGER NOT NULL DEFAULT 1,
  UNIQUE (school_id, key)
);
INSERT INTO settings_new (key, value, school_id) SELECT key, value, 1 FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;
CREATE INDEX IF NOT EXISTS ix_settings_school ON settings(school_id);

-- ---------------------------------------------------------------- academics
ALTER TABLE academic_years  ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE terms           ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE grade_levels    ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE grade_categories ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE subjects        ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE classes         ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE teacher_assignments ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE timetable_sessions ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE timetable_constraints ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE assignments     ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------- records
ALTER TABLE attendance_records ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE grades             ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE observations       ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE student_parent_links ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE attendance_scans   ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE documents          ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------- finance
ALTER TABLE fee_structures   ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE invoices         ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE payments         ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE expenses         ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------- communications
ALTER TABLE announcements    ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notifications    ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE parent_conversations ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;
ALTER TABLE parent_messages  ADD COLUMN school_id INTEGER NOT NULL DEFAULT 1;

-- ---------------------------------------------------------------- audit + sync
-- Which school an action belongs to (Phase 6 requirement). Nullable: legacy
-- rows and platform-level actions carry NULL school.
ALTER TABLE audit_logs       ADD COLUMN school_id INTEGER;
ALTER TABLE sync_log         ADD COLUMN school_id INTEGER;
UPDATE audit_logs SET school_id = (
  SELECT u.school_id FROM users u WHERE u.id = audit_logs.user_id
) WHERE school_id IS NULL AND user_id IS NOT NULL;
UPDATE sync_log SET school_id = (
  SELECT u.school_id FROM users u WHERE u.id = sync_log.user_id
) WHERE school_id IS NULL AND user_id IS NOT NULL;

-- ---------------------------------------------------------------- tenant indexes
CREATE INDEX IF NOT EXISTS ix_academic_years_school ON academic_years(school_id);
CREATE INDEX IF NOT EXISTS ix_classes_school ON classes(school_id);
CREATE INDEX IF NOT EXISTS ix_subjects_school ON subjects(school_id);
CREATE INDEX IF NOT EXISTS ix_teacher_assignments_school ON teacher_assignments(school_id);
CREATE INDEX IF NOT EXISTS ix_timetable_school ON timetable_sessions(school_id);
CREATE INDEX IF NOT EXISTS ix_assignments_school ON assignments(school_id);
CREATE INDEX IF NOT EXISTS ix_attendance_school ON attendance_records(school_id);
CREATE INDEX IF NOT EXISTS ix_grades_school ON grades(school_id);
CREATE INDEX IF NOT EXISTS ix_observations_school ON observations(school_id);
CREATE INDEX IF NOT EXISTS ix_spl_school ON student_parent_links(school_id);
CREATE INDEX IF NOT EXISTS ix_invoices_school ON invoices(school_id);
CREATE INDEX IF NOT EXISTS ix_payments_school ON payments(school_id);
CREATE INDEX IF NOT EXISTS ix_expenses_school ON expenses(school_id);
CREATE INDEX IF NOT EXISTS ix_fee_structures_school ON fee_structures(school_id);
CREATE INDEX IF NOT EXISTS ix_announcements_school ON announcements(school_id);
CREATE INDEX IF NOT EXISTS ix_notifications_school ON notifications(school_id);
CREATE INDEX IF NOT EXISTS ix_parent_conversations_school ON parent_conversations(school_id);
CREATE INDEX IF NOT EXISTS ix_documents_school ON documents(school_id);
CREATE INDEX IF NOT EXISTS ix_users_school ON users(school_id);
CREATE INDEX IF NOT EXISTS ix_students_school ON students(school_id);
CREATE INDEX IF NOT EXISTS ix_teachers_school ON teachers(school_id);
CREATE INDEX IF NOT EXISTS ix_parents_school ON parents(school_id);
CREATE INDEX IF NOT EXISTS ix_audit_school ON audit_logs(school_id);

-- ---------------------------------------------------------------- school-scoped counters
-- Document numbering stays globally unique (codes are shared namespaces),
-- which every school reads from. No change to the counters table.
