-- EduPilot — upgrade 0005: PLATFORM SUPER ADMIN + SUBSCRIPTION ENFORCEMENT.
-- ADDITIVE ONLY: no table is dropped or rebuilt; no teacher/parent data or
-- table structure changes. Three things happen here:
--   1. Subscription pricing model: 500 MAD setup fee + 600 MAD annual fee per
--      school (columns on plans/licenses; backfilled from defaults).
--   2. An explicit per-school subscription_status lever the Platform Super
--      Admin controls: active | inactive | suspended.
--   3. Exactly ONE platform Super Admin account exists afterwards: the seeded
--      Touilebabdelmounim74@gmail.com (temporary password, forced first-login
--      change). Any other account previously holding the super_admin role is
--      demoted to a school-level administrator with the `owner` profile so all
--      existing school-admin capabilities are preserved.

-- ---------------------------------------------------------------- pricing model
ALTER TABLE subscription_plans ADD COLUMN setup_fee REAL NOT NULL DEFAULT 500; -- MAD, one-time
ALTER TABLE subscription_plans ADD COLUMN annual_fee  REAL NOT NULL DEFAULT 600; -- MAD, per year
ALTER TABLE school_licenses  ADD COLUMN setup_fee REAL NOT NULL DEFAULT 500;
ALTER TABLE school_licenses  ADD COLUMN annual_fee  REAL NOT NULL DEFAULT 600;

-- keep license fee snapshots aligned with their plan
UPDATE school_licenses SET
  setup_fee = (SELECT setup_fee FROM subscription_plans WHERE subscription_plans.id = school_licenses.plan_id),
  annual_fee = (SELECT annual_fee FROM subscription_plans WHERE subscription_plans.id = school_licenses.plan_id);

-- make the pricing visible on the default plans (price_note is owner-editable)
UPDATE subscription_plans
  SET price_note = COALESCE(price_note, '500 MAD setup + 600 MAD/year')
  WHERE price_note IS NULL;

-- ---------------------------------------------------------------- subscription lever
ALTER TABLE schools ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'active'
  CHECK (subscription_status IN ('active','inactive','suspended'));
-- backfill: suspended/archived schools keep their access blocked; others start active
UPDATE schools SET subscription_status = 'suspended' WHERE status IN ('suspended','archived');

-- ---------------------------------------------------------------- super admin account
-- 1) demote every account that previously held the platform role, EXCEPT the
--    Super Admin being seeded below (identified by username/email). Demoted
--    accounts keep every school-level capability through the `owner` profile.
UPDATE users SET role = 'admin', perm_profile = 'owner', updated_at = datetime('now')
WHERE role = 'super_admin'
  AND id NOT IN (
    SELECT id FROM users
    WHERE lower(email) = 'touilebabdelmounim74@gmail.com' OR username = 'touilebabdelmounim74'
  );

-- 2) seed the Super Admin when no account owns that email/username yet.
--    Temporary password '12345' (bcrypt); must_change_password forces a secure
--    change on first login through /change-password.
INSERT INTO users (username, password_hash, role, full_name, email, phone, active, must_change_password, school_id, status, is_demo)
SELECT 'touilebabdelmounim74', '$2b$10$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO', 'super_admin', 'Platform Super Admin', 'Touilebabdelmounim74@gmail.com', NULL, 1, 1, 1, 'active', 0
WHERE NOT EXISTS (
  SELECT 1 FROM users WHERE lower(email) = 'touilebabdelmounim74@gmail.com' OR username = 'touilebabdelmounim74'
);

-- 3) if the Super Admin email already belonged to an existing account, promote
--    that account in place (keeps its username) and resets the password to the
--    temporary one with the forced-change flag.
UPDATE users SET role = 'super_admin', password_hash = '$2b$10$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO',
  must_change_password = 1, active = 1, status = 'active', updated_at = datetime('now')
WHERE lower(email) = 'touilebabdelmounim74@gmail.com' AND role != 'super_admin';

-- ---------------------------------------------------------------- audit trail
INSERT INTO subscription_history (school_id, license_id, action, note, actor_id)
SELECT s.id, (SELECT id FROM school_licenses WHERE school_id = s.id ORDER BY id DESC LIMIT 1), 'subscription_initialized', 'setup 500 MAD + 600 MAD/year', NULL
FROM schools s
WHERE NOT EXISTS (SELECT 1 FROM subscription_history h WHERE h.school_id = s.id AND h.action = 'subscription_initialized');
