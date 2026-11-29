-- مهاجرت ۰۰۵۰: تنظیم مستقل دسترسی به ابزارهای عمومی سایت.
-- مقدار پیش‌فرض false است تا رفتار فعلی ابزارها تغییر نکند.
INSERT OR IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('tool_access_assistant', 'false'),
  ('tool_access_voiceTyping', 'false'),
  ('tool_access_mootCourt', 'false'),
  ('tool_access_calculators', 'false'),
  ('tool_access_legalBank', 'false'),
  ('tool_access_caseBank', 'false'),
  ('tool_access_ekhtebar', 'false');
