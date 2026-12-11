-- EduPilot — upgrade 0008: HOSTINGER CENTRAL SYNC SUPPORT.
--
-- Adds the bookkeeping table the Hostinger sync engine uses to remember
-- which locally-applied mutations have already been pushed to the central
-- MySQL backend. The sync_log table itself is unchanged (its rows are the
-- source of truth for what to push); this new table only tracks push
-- receipts so retries are idempotent.
--
-- Design:
--   * One row per (client_uuid) — pushed_at NULL means "queued for next push".
--   * UNIQUE(client_uuid) so concurrent cycles cannot double-insert.
--   * pushed_by is 'hostinger-sync' for normal cycles, 'manual' when the
--     Super Admin forces a re-push from the dashboard.

CREATE TABLE IF NOT EXISTS hostinger_push_log (
  client_uuid TEXT PRIMARY KEY,
  pushed_at   TEXT,
  pushed_by   TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Index to speed up the "find unpushed applied mutations" query.
CREATE INDEX IF NOT EXISTS idx_hostinger_push_log_pushed_at
  ON hostinger_push_log(pushed_at);
