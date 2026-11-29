-- DOTIC is an approved primary legal source for the Academy when the record
-- retains a direct HTTPS link to DOTIC, Qavanin, or the Official Gazette.
-- Dataset provenance alone is not sufficient: records without a direct official
-- source URL remain in needs_review. Existing verified rows are never downgraded.
UPDATE legal_laws
SET status='verified',
    source_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
    source_name='پیکره پژوهشی قوانین ایران (برگرفته از DOTIC؛ منبع رسمی مورد تأیید آکادمی)',
    notes=COALESCE(notes || '؛ ','') || 'منبع DOTIC و پیوند مستقیم مرجع رسمی در سیاست منابع معتبر آکادمی پذیرفته شد.'
WHERE status='needs_review'
  AND slug LIKE 'iran-ir-%'
  AND official_source_url IS NOT NULL
  AND (
    lower(official_source_url) GLOB 'https://dotic.ir/*'
    OR lower(official_source_url) GLOB 'https://www.dotic.ir/*'
    OR lower(official_source_url) GLOB 'https://media.dotic.ir/*'
    OR lower(official_source_url) GLOB 'https://qavanin.ir/*'
    OR lower(official_source_url) GLOB 'https://www.qavanin.ir/*'
    OR lower(official_source_url) GLOB 'https://rrk.ir/*'
    OR lower(official_source_url) GLOB 'https://www.rrk.ir/*'
  );

UPDATE legal_articles
SET status='verified',
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE status='needs_review'
  AND law_id IN (
    SELECT id FROM legal_laws
    WHERE slug LIKE 'iran-ir-%'
      AND status='verified'
      AND official_source_url IS NOT NULL
  );
