-- ۰۰۲۶: ثبت رویدادهای مدیریتی عیب‌یابی و بازیابی ورود اعضا.
CREATE TABLE IF NOT EXISTS member_auth_admin_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('unlock','resend-verification','password-reset','revoke-sessions')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_member_auth_events_target ON member_auth_admin_events(target_user_id,created_at DESC);
