-- Per-member AI request accounting. No prompt, response, file content, or IP is stored.
CREATE TABLE IF NOT EXISTS assistant_usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  mode TEXT NOT NULL,
  provider TEXT,
  result TEXT NOT NULL CHECK (result IN ('success','error')),
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_assistant_usage_created ON assistant_usage_events(created_at);
CREATE INDEX IF NOT EXISTS idx_assistant_usage_user_created ON assistant_usage_events(user_id, created_at);
