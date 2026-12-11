-- EduPilot — upgrade 0009: SUPER ADMIN BOOTSTRAP CREDENTIALS (final).
--
-- This migration RESTORES the platform Super Admin to the deployment-owner
-- credentials, reverting the neutral rename done in 0007. The account is
-- the bootstrap entry point: the Super Admin logs in with these defaults,
-- then changes them from the settings panel.
--
--   Email:     touilebabdelmounim74@gmail.com
--   Password:  12345  (bcrypt hash below — verified against bcryptjs)
--
-- must_change_password is set to 0 so the Super Admin can access the portal
-- IMMEDIATELY upon login (no forced /change-password redirect). The Super
-- Admin is expected to change the password voluntarily from the settings
-- panel after first login.
--
-- IDEMPOTENT: re-running is a no-op once the credentials match.

UPDATE users
SET username             = 'touilebabdelmounim74',
    email                = 'Touilebabdelmounim74@gmail.com',
    full_name            = 'Platform Super Admin',
    password_hash        = '$2b$10$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO',
    role                 = 'super_admin',
    status               = 'active',
    active               = 1,
    must_change_password = 0,
    is_demo              = 0,
    school_id            = 1,
    updated_at           = datetime('now')
WHERE role = 'super_admin';

-- If NO super_admin exists at all (fresh DB without the seed), insert one.
-- This is the SQL-level safety net; a TypeScript-level bootstrap in db.ts
-- provides a second safety net at runtime.
INSERT INTO users (username, password_hash, role, full_name, email, phone, active, must_change_password, school_id, status, is_demo)
SELECT 'touilebabdelmounim74',
       '$2b$10$dFd42G1J6VGn5lXiFuIBY..ILNDHJx/9YBWJDjAuCbRjf8ZzF9cRO',
       'super_admin', 'Platform Super Admin', 'Touilebabdelmounim74@gmail.com',
       NULL, 1, 0, 1, 'active', 0
WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'super_admin');
