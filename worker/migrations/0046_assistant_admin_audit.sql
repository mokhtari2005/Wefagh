-- Private operational audit for legal assistant runs. No user prompt, answer, file content or user identifier is stored.
CREATE TABLE IF NOT EXISTS assistant_audit_events (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('success','error')),
  provider TEXT,
  bank_status TEXT,
  web_status TEXT,
  web_routes_json TEXT NOT NULL DEFAULT '[]',
  web_sources_json TEXT NOT NULL DEFAULT '[]',
  law_matches_json TEXT NOT NULL DEFAULT '[]',
  authority_matches_json TEXT NOT NULL DEFAULT '[]',
  review_status TEXT,
  error_stage TEXT,
  error_code TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_assistant_audit_created_at ON assistant_audit_events(created_at DESC);
