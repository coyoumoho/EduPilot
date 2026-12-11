-- EduPilot — upgrade 0006: ONLINE-FIRST AUTH ENTITLEMENT LAYER.
-- ADDITIVE ONLY: no existing table is dropped or rebuilt; teachers/parents
-- structure untouched. This migration introduces:
--   1. `entitlements` — the encrypted local cache of the signed
--      entitlement/session token issued by the backend on the first online
--      login of a device (upgrade 0006 auth layer).
--   2. The `revoked` user status used by the Super Admin kill-switch:
--      the column already exists (0003, no CHECK constraint), so this
--      migration only documents it; existing rows are untouched.
-- The token itself is never stored in plain text: the row keeps AES-256-GCM
-- ciphertext (`blob` + `nonce`) whose key is derived from a machine
-- fingerprint, so a copied data directory does not decrypt on another
-- machine, and the payload is additionally protected by an Ed25519
-- signature verified on every offline launch.

CREATE TABLE IF NOT EXISTS entitlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL DEFAULT '',
  nonce TEXT NOT NULL,                -- AES-GCM iv, hex
  blob TEXT NOT NULL,                 -- encrypted signed token (ciphertext+tag), base64
  issued_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, device_id)
);
CREATE INDEX IF NOT EXISTS ix_entitlements_user ON entitlements(user_id);
