-- Daily free assistant quota: five valid requests per account or IP in Tehran-local day.
-- Store only a one-way identity hash; never persist raw user IDs or IP addresses.
CREATE TABLE IF NOT EXISTS assistant_daily_quotas (
  identity_hash TEXT NOT NULL,
  quota_day TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count BETWEEN 0 AND 5),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (identity_hash, quota_day)
);
CREATE INDEX IF NOT EXISTS idx_assistant_daily_quotas_day ON assistant_daily_quotas(quota_day);
