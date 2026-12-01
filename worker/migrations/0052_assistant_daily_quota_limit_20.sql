-- Daily assistant quota: raise the per-day cap from 5 to 20 (code: ASSISTANT_DAILY_LIMIT).
-- SQLite cannot ALTER a CHECK constraint, so rebuild the table preserving every
-- existing row: today's counters carry over unchanged (a user who already asked
-- 5 questions today gets 15 more, not a fresh 20). No rows are deleted.
-- Admin users are exempt from the cap in code and never consume the counter.
CREATE TABLE IF NOT EXISTS assistant_daily_quotas_new (
  identity_hash TEXT NOT NULL,
  quota_day TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count BETWEEN 0 AND 20),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (identity_hash, quota_day)
);
INSERT OR IGNORE INTO assistant_daily_quotas_new (identity_hash, quota_day, request_count, updated_at)
  SELECT identity_hash, quota_day, request_count, updated_at FROM assistant_daily_quotas;
DROP TABLE assistant_daily_quotas;
ALTER TABLE assistant_daily_quotas_new RENAME TO assistant_daily_quotas;
CREATE INDEX IF NOT EXISTS idx_assistant_daily_quotas_day ON assistant_daily_quotas(quota_day);
