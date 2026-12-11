-- EduPilot — upgrade 0007: SUPER ADMIN REBRAND + DEMO MODE ABOLISHED.
--
-- This migration is ADDITIVE ONLY (no table is dropped, no domain data is
-- touched). Two things happen:
--
--   1. The single platform Super Admin account is renamed from the personal
--      identifier `touilebabdelmounim74` to the neutral, deployment-owned
--      `superadmin` username. The email becomes `superadmin@edupilot.local`
--      so the account no longer references an individual person. The password
--      is reset to a fresh temporary bcrypt hash (`EduPilot@2026`) with the
--      forced first-login change still in effect.
--
--   2. The `demo_mode` setting is forced off — demo seeding routes already
--      return 410 Gone, this just makes the persisted state match.
--
-- This migration is IDEMPOTENT: re-running it is a no-op once the rename has
-- happened.

-- ----------------------------------------------------------------- 1. rename
-- Rename only the platform super_admin (the one migrated in 0005). Other
-- accounts keep their username. The WHERE clause on the OLD username/email
-- keeps this idempotent.
UPDATE users
SET username  = 'superadmin',
    email     = 'superadmin@edupilot.local',
    full_name = 'Platform Super Admin',
    -- bcrypt hash of "EduPilot@2026" — forced change at next login
    password_hash        = '$2b$10$pn67UqGHVuiKQEE6Z4vlSuwaZjq.6oIw5w1jFgU31hyvTaRB3ysUK',
    must_change_password = 1,
    updated_at           = datetime('now')
WHERE role = 'super_admin'
  AND (username = 'touilebabdelmounim74' OR lower(email) = 'touilebabdelmounim74@gmail.com');

-- ----------------------------------------------------------------- 2. demo off
UPDATE settings
SET value = '0'
WHERE key = 'demo_mode'
  AND value = '1';

-- Audit trail of the rename for traceability.
INSERT INTO audit_logs (user_id, action, entity, entity_id, details, ip, school_id)
SELECT id, 'superadmin_renamed', 'user', id,
       JSON('{"from":"touilebabdelmounim74","to":"superadmin","reason":"neutral_rebrand"}'),
       NULL, school_id
FROM users
WHERE role = 'super_admin'
  AND username = 'superadmin'
  AND NOT EXISTS (
    SELECT 1 FROM audit_logs
    WHERE action = 'superadmin_renamed'
      AND entity = 'user'
      AND details LIKE '%neutral_rebrand%'
  );
