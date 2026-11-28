-- Apply the Academy's explicit source-approval policy to records already imported.
-- This is limited to Ekhtbar and records carrying a direct Qavanin / Official Gazette source label.
-- The DOTIC-derived research snapshot is deliberately excluded.
UPDATE legal_laws
SET status='verified',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_name=CASE
      WHEN source_name LIKE 'پایگاه خبری اختبار%' THEN 'پایگاه خبری اختبار (منبع مورد تأیید آکادمی)'
      ELSE source_name
    END,
    notes=CASE
      WHEN source_name LIKE 'پایگاه خبری اختبار%' AND COALESCE(notes,'') NOT LIKE '%منبع مورد تأیید آکادمی%'
        THEN COALESCE(notes || '؛ ','') || 'منبع مورد تأیید آکادمی برای ورود اسناد؛ پیوند منبع اصلی در source_url حفظ شده است.'
      ELSE notes
    END
WHERE status='needs_review'
  AND (
    source_name LIKE 'پایگاه خبری اختبار%'
    OR source_name='سامانه ملی قوانین و مقررات / روزنامه رسمی (پیوند مستقیم در سند)'
  );

UPDATE legal_articles
SET status='verified',
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE status='needs_review'
  AND law_id IN (
    SELECT id FROM legal_laws
    WHERE status='verified'
      AND (
        source_name LIKE 'پایگاه خبری اختبار%'
        OR source_name='سامانه ملی قوانین و مقررات / روزنامه رسمی (پیوند مستقیم در سند)'
      )
  );
